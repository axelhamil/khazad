import { describeError, KhazadError } from "@packages/kit/errors";
import { isObject, type JsonObject, num, optStr, str } from "@packages/kit/values";
import { textArray } from "@packages/pg/catalog";
import type { Row, Session, Tx } from "@packages/pg/connection";
import { visitPlan } from "../domain/plan-analysis.ts";
import {
	type ChangedColumn,
	type ChangedRows,
	type ColumnMasks,
	type ColumnRun,
	captureGap,
	maskedComparison,
	notCompared,
	quickComparison,
	type RowChanges,
	type Varying,
	type VaryingRuns,
	varyingColumns,
} from "../domain/row-changes.ts";
import type { TableChanges } from "../domain/write-effects.ts";
import {
	analyzeTables,
	checkConstraintsNow,
	createIndexes,
	inSavepoint,
	type MeasureInput,
	planOf,
	runSetups,
	verbosePlan,
	withPrepared,
} from "./measure.ts";
import { withEffects } from "./write-counters.ts";

const SAVEPOINT = "khazad_changes";
const CHANGES = "pg_temp.khazad_changes";
const RETURNED = "RETURNING";
const NET = `
	SELECT relation, content, sum(side) AS n FROM ${CHANGES} GROUP BY relation, content HAVING sum(side) <> 0`;
const SIDE = "CASE WHEN n > 0 THEN 'added' ELSE 'removed' END";
const ROWS_SQL = `
	WITH net AS (${NET}), masked AS (
	  SELECT relation, n, (content - ARRAY(SELECT jsonb_array_elements_text($1::text::jsonb -> relation)))::text AS content FROM net
	)
	SELECT relation, ${SIDE} AS side, sum(abs(n))::float8 AS rows,
	       sum(hashtextextended(content, 0)::numeric * abs(n))::text AS digest
	FROM masked GROUP BY 1, 2 ORDER BY 1, 2`;
const COLUMNS_SQL = `
	WITH net AS (${NET})
	SELECT relation, ${SIDE} AS side, c.key AS column_name,
	       sum(hashtextextended(c.value::text, 0)::numeric * abs(n))::text AS digest
	FROM net CROSS JOIN LATERAL jsonb_each(content) c GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`;
const CAPTURED_SQL = `
	SELECT relation, count(*) FILTER (WHERE side = 1)::float8 AS added, count(*) FILTER (WHERE side = -1)::float8 AS removed
	FROM ${CHANGES} WHERE relation <> '${RETURNED}' GROUP BY 1 ORDER BY 1`;
const CAPTURE_DDL = [
	"CREATE TEMP TABLE khazad_changes (relation text NOT NULL, side int NOT NULL, content jsonb NOT NULL)",
	`CREATE FUNCTION pg_temp.khazad_capture() RETURNS trigger LANGUAGE plpgsql AS $khazad$
	BEGIN
	  IF TG_OP <> 'INSERT' THEN INSERT INTO ${CHANGES} SELECT TG_ARGV[0], -1, to_jsonb(o) FROM khazad_old o; END IF;
	  IF TG_OP <> 'DELETE' THEN INSERT INTO ${CHANGES} SELECT TG_ARGV[0], 1, to_jsonb(n) FROM khazad_new n; END IF;
	  RETURN NULL;
	END $khazad$`,
];
const EVENTS = [
	{ event: "INSERT", transitions: "NEW TABLE AS khazad_new" },
	{ event: "UPDATE", transitions: "OLD TABLE AS khazad_old NEW TABLE AS khazad_new" },
	{ event: "DELETE", transitions: "OLD TABLE AS khazad_old" },
];

interface Side {
	input: MeasureInput;
	setups: MeasureInput["setups"];
}

interface CaptureRequest {
	before: Side;
	after: Side;
	tables: string[];
}

type Capture = (side: Side, read: (tx: Tx) => Promise<ChangedRows[]>) => Promise<ChangedRows[]>;

class CaptureGap extends KhazadError {}

export async function compareRowChanges(
	session: Session,
	baseline: MeasureInput,
	candidate: MeasureInput,
	tables: string[],
): Promise<RowChanges> {
	const request: CaptureRequest = {
		before: { input: baseline, setups: [] },
		after: { input: candidate, setups: candidate.setups.slice(baseline.setups.length) },
		tables,
	};

	try {
		return await session.transaction("write", async (tx) => {
			await runSetups(tx, baseline.setups);
			await analyzeTables(tx, baseline.analyzeTables);
			await tx.attempt("SET LOCAL track_counts = on");

			return comparedInTransaction(tx, request);
		});
	} catch (error) {
		if (error instanceof CaptureGap) return notCompared(error.message);

		return notCompared(`the changed rows could not be captured: ${describeError(error)}`);
	}
}

async function comparedInTransaction(tx: Tx, request: CaptureRequest): Promise<RowChanges> {
	const { before, after } = request;

	await assertNoForeignTarget(tx, before);

	const run = captureRunner(tx, request);
	const rows = (side: Side, masks: ColumnMasks = {}) => run(side, (inside) => readRows(inside, masks));
	const quick = quickComparison([await rows(before), await rows(before)], await rows(after));

	if (quick) return quick;

	const varying = { before: await varyingOn(run, before), after: await varyingOn(run, after) };
	const masks = { before: masksOf(varying.before), after: masksOf(varying.after) };

	return maskedComparison(varying, await rows(before, masks.before), await rows(after, masks.after));
}

async function varyingOn(run: Capture, side: Side): Promise<Varying> {
	const runs: VaryingRuns = [await columnRun(run, side), await columnRun(run, side)];

	return varyingColumns(runs);
}

async function columnRun(run: Capture, side: Side): Promise<ColumnRun> {
	const columns: ChangedColumn[] = [];
	const rows = await run(side, async (tx) => {
		columns.push(...(await readColumnDigests(tx)));

		return readRows(tx, {});
	});

	return { rows, columns };
}

function masksOf(varying: Varying): ColumnMasks {
	return "columns" in varying ? varying.columns : {};
}

function captureRunner(tx: Tx, { tables }: CaptureRequest): Capture {
	let position = 0;

	return async ({ input, setups }, read) => {
		position += 1;

		const seed = position / 100;

		return inSavepoint(tx, SAVEPOINT, async () => {
			await runSetups(tx, setups);
			await createIndexes(tx, input.indexes);
			await checkConstraintsNow(tx, input.setups);
			await installCapture(tx, tables);
			await tx.rows(`SELECT setseed(${seed})`);

			const { result, effects } = await withPrepared(tx, input.query, input.params, (execute) =>
				withEffects(tx, () => tx.rows(execute)),
			);

			await keepReturned(tx, result);
			await assertAllCaptured(tx, effects.changes);

			return read(tx);
		});
	};
}

async function installCapture(tx: Tx, tables: string[]): Promise<void> {
	for (const ddl of CAPTURE_DDL) await tx.rows(ddl);

	for (const { name, root } of await captureTargets(tx, tables))
		for (const { event, transitions } of EVENTS)
			await tx.rows(
				`CREATE TRIGGER khazad_${event.toLowerCase()} AFTER ${event} ON ${name} REFERENCING ${transitions}
				 FOR EACH STATEMENT EXECUTE FUNCTION pg_temp.khazad_capture(${quoteText(root)})`,
			);
}

async function captureTargets(tx: Tx, tables: string[]): Promise<{ name: string; root: string }[]> {
	const rows = await tx.rows(
		`SELECT DISTINCT format('%I.%I', n.nspname, c.relname) AS name, format('%I.%I', rn.nspname, r.relname) AS root
		 FROM unnest($1::text[]) AS changed(name)
		 CROSS JOIN LATERAL (
		   SELECT to_regclass(changed.name)::oid AS oid
		   UNION SELECT relid::oid FROM pg_partition_ancestors(to_regclass(changed.name))
		 ) t
		 JOIN pg_class c ON c.oid = t.oid
		 JOIN pg_namespace n ON n.oid = c.relnamespace
		 JOIN pg_class r ON r.oid = coalesce(pg_partition_root(c.oid)::oid, c.oid)
		 JOIN pg_namespace rn ON rn.oid = r.relnamespace
		 ORDER BY name`,
		[textArray(tables)],
	);

	return rows.map((row) => ({ name: str(row, "name"), root: str(row, "root") }));
}

function quoteText(text: string): string {
	return `'${text.replaceAll("'", "''")}'`;
}

async function keepReturned(tx: Tx, rows: Row[]): Promise<void> {
	if (rows.length === 0) return;

	const json = JSON.stringify(rows, (_, value: unknown) => (typeof value === "bigint" ? String(value) : value));

	await tx.rows(
		`INSERT INTO ${CHANGES} SELECT '${RETURNED}', 1, value FROM jsonb_array_elements($1::text::jsonb) value`,
		[json],
	);
}

async function assertAllCaptured(tx: Tx, changes: TableChanges[]): Promise<void> {
	const rows = await tx.rows(CAPTURED_SQL);
	const captured = rows.map((row) => ({
		table: str(row, "relation"),
		added: num(row, "added"),
		removed: num(row, "removed"),
	}));
	const gap = captureGap(await byPartitionRoot(tx, changes), captured);

	if (gap) throw new CaptureGap(gap);
}

async function byPartitionRoot(tx: Tx, changes: TableChanges[]): Promise<TableChanges[]> {
	const tables = changes.filter(({ table }) => !/^pg_temp\w*\.khazad_changes$/.test(table));
	const targets = await captureTargets(
		tx,
		tables.map(({ table }) => table),
	);
	const roots = new Map<string, TableChanges>();

	for (const change of tables) {
		const table = targets.find(({ name }) => name === change.table)?.root ?? change.table;
		const total = roots.get(table) ?? { table, inserted: 0, updated: 0, deleted: 0, hotUpdated: 0 };

		roots.set(table, {
			table,
			inserted: total.inserted + change.inserted,
			updated: total.updated + change.updated,
			deleted: total.deleted + change.deleted,
			hotUpdated: total.hotUpdated + change.hotUpdated,
		});
	}

	return [...roots.values()];
}

async function readRows(tx: Tx, masks: ColumnMasks): Promise<ChangedRows[]> {
	const rows = await tx.rows(ROWS_SQL, [JSON.stringify(masks)]);

	return rows.map((row) => ({
		relation: str(row, "relation"),
		side: sideOf(row),
		rows: num(row, "rows"),
		digest: str(row, "digest"),
	}));
}

async function readColumnDigests(tx: Tx): Promise<ChangedColumn[]> {
	const rows = await tx.rows(COLUMNS_SQL);

	return rows.map((row) => ({
		relation: str(row, "relation"),
		side: sideOf(row),
		column: str(row, "column_name"),
		digest: str(row, "digest"),
	}));
}

function sideOf(row: Row): ChangedRows["side"] {
	return str(row, "side") === "added" ? "added" : "removed";
}

async function assertNoForeignTarget(tx: Tx, { input }: Side): Promise<void> {
	const targets = writtenRelations(planOf(await verbosePlan(tx, input.query, input.params)));
	const foreign = await tx.rows(
		`SELECT name FROM unnest($1::text[]) AS target(name)
		 JOIN pg_class c ON c.relkind = 'f' JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname || '.' || c.relname = name
		 ORDER BY name`,
		[textArray(targets)],
	);
	const [first] = foreign;

	if (first) throw new CaptureGap(`${str(first, "name")} is a foreign table: no trigger can capture what it changes`);
}

function writtenRelations(plan: JsonObject): string[] {
	const written = visitPlan(plan)
		.filter(({ node }) => optStr(node, "Operation") !== undefined)
		.flatMap(({ node }) => [node, ...(Array.isArray(node["Target Tables"]) ? node["Target Tables"] : [])])
		.filter(isObject);

	return written.flatMap((node) => {
		const schema = optStr(node, "Schema");
		const name = optStr(node, "Relation Name");

		return schema && name ? [`${schema}.${name}`] : [];
	});
}

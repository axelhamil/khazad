import { describeError, KhazadError } from "@packages/kit/errors";
import { quoteLiteral } from "@packages/kit/sql-text";
import { num, str } from "@packages/kit/values";
import { textArray } from "@packages/pg/catalog";
import type { Row, Session, TextRows, Tx } from "@packages/pg/connection";
import {
	type ChangedColumn,
	type ChangedRows,
	type ColumnMasks,
	type ColumnRun,
	captureGap,
	maskedComparison,
	notCompared,
	quickComparison,
	RETURNED,
	type RowChanges,
	unseenReason,
	type Varying,
	type VaryingRuns,
	varyingColumns,
} from "../domain/row-changes.ts";
import type { TableChanges, WriteEffects } from "../domain/write-effects.ts";
import {
	analyzeTables,
	checkConstraintsNow,
	createIndexes,
	inSavepoint,
	type MeasureInput,
	runSetups,
	withPrepared,
} from "./measure.ts";
import { withEffects } from "./write-counters.ts";

const SAVEPOINT = "khazad_changes";
const RESERVED = "khazad_changes";
const CHANGES = `pg_temp.${RESERVED}`;
const OWN_PATH = "pg_catalog, pg_temp";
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
	`CREATE TEMP TABLE ${RESERVED} (relation text NOT NULL, side int NOT NULL, content jsonb NOT NULL)`,
	`CREATE FUNCTION pg_temp.khazad_capture() RETURNS trigger LANGUAGE plpgsql
	 SECURITY DEFINER SET search_path = ${OWN_PATH} AS $khazad$
	#variable_conflict use_variable
	BEGIN
	  IF TG_OP <> 'INSERT' THEN INSERT INTO ${CHANGES} SELECT TG_ARGV[0], -1, to_jsonb(o.*) FROM khazad_old o; END IF;
	  IF TG_OP <> 'DELETE' THEN INSERT INTO ${CHANGES} SELECT TG_ARGV[0], 1, to_jsonb(n.*) FROM khazad_new n; END IF;
	  RETURN NULL;
	END $khazad$`,
];
const EVENTS = [
	{ event: "INSERT", transitions: "NEW TABLE AS khazad_new" },
	{ event: "UPDATE", transitions: "OLD TABLE AS khazad_old NEW TABLE AS khazad_new" },
	{ event: "DELETE", transitions: "OLD TABLE AS khazad_old" },
];

export interface CandidateInput extends MeasureInput {
	addedSetups: MeasureInput["setups"];
}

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
	candidate: CandidateInput,
	tables: string[],
): Promise<RowChanges> {
	const request: CaptureRequest = {
		before: { input: baseline, setups: [] },
		after: { input: candidate, setups: candidate.addedSetups },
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

	await assertFreeName(tx);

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
			await withOwnPath(tx, () => installCapture(tx, tables));
			await tx.rows(`SELECT pg_catalog.setseed(${seed})`);

			const { result, effects } = await withPrepared(tx, input.query, input.params, (execute) =>
				withEffects(tx, () => tx.texts(execute)),
			);

			return withOwnPath(tx, async () => {
				await keepReturned(tx, result, input.query.effect === "write");
				await assertAllCaptured(tx, effects);

				return read(tx);
			});
		});
	};
}

async function withOwnPath<T>(tx: Tx, work: () => Promise<T>): Promise<T> {
	const setPath = (path: string) => tx.rows("SELECT pg_catalog.set_config('search_path', $1, true)", [path]);
	const [row] = await tx.rows("SELECT pg_catalog.current_setting('search_path') AS path");

	await setPath(OWN_PATH);

	const result = await work();

	await setPath(row ? str(row, "path") : "");

	return result;
}

async function assertFreeName(tx: Tx): Promise<void> {
	const taken = await tx.rows(
		`SELECT 1 FROM pg_catalog.pg_class WHERE relname = '${RESERVED}'
		 UNION ALL SELECT 1 FROM pg_catalog.pg_type WHERE typname = '${RESERVED}'`,
	);

	if (taken.length > 0)
		throw new CaptureGap(`the database has its own ${RESERVED}, the name khazad captures the rows under`);
}

async function installCapture(tx: Tx, tables: string[]): Promise<void> {
	for (const ddl of CAPTURE_DDL) await tx.rows(ddl);

	for (const { name, root } of await captureTargets(tx, tables))
		for (const { event, transitions } of EVENTS)
			await tx.rows(
				`CREATE TRIGGER khazad_${event.toLowerCase()} AFTER ${event} ON ${name} REFERENCING ${transitions}
				 FOR EACH STATEMENT EXECUTE FUNCTION pg_temp.khazad_capture(${quoteLiteral(root)})`,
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

async function keepReturned(tx: Tx, { columns, rows }: TextRows, named: boolean): Promise<void> {
	if (rows.length === 0) return;

	const keys = columns.map((name, index) => (named ? `${name} (column ${index + 1})` : `column ${index + 1}`));
	const contents = rows.map((row) => Object.fromEntries(row.map((value, index) => [keys[index] ?? "", value])));

	await tx.rows(
		`INSERT INTO ${CHANGES} SELECT '${RETURNED}', 1, value FROM jsonb_array_elements($1::text::jsonb) value`,
		[JSON.stringify(contents)],
	);
}

async function assertAllCaptured(tx: Tx, { changes, unseen }: WriteEffects): Promise<void> {
	if (unseen.length > 0) throw new CaptureGap(unseenReason(unseen));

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
	const tables = changes.filter(({ table }) => !table.endsWith(`.${RESERVED}`));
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

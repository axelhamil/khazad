import { isTenantColumn, tenantColumnNames } from "@packages/kit/tenant-columns";
import { bool, compareText, type JsonObject, num, str, strList } from "@packages/kit/values";
import { textArray } from "@packages/pg/catalog";
import type { Tx } from "@packages/pg/connection";
import { type SecurityFinding, securityFinding } from "../domain/security-rules.ts";

interface TenantTable {
	object: string;
	columns: string[];
	rls: boolean;
	policies: number;
}

interface PolicyColumns {
	object: string;
	policy: string;
	permissive: boolean;
	command: string;
	refs: { schema: string; table: string; column: string; own: boolean }[];
}

const ALL_COMMANDS = "*";

const TENANT_COLUMNS_SQL = `
	SELECT format('%I.%I', n.nspname, c.relname) AS object, n.nspname AS schema, c.relname AS table,
	       a.attname AS column, c.relrowsecurity AS rls,
	       (SELECT count(*) FROM pg_catalog.pg_policy p WHERE p.polrelid = c.oid)::int AS policies
	FROM pg_catalog.pg_class c
	JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
	JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
	WHERE c.relkind IN ('r', 'p') AND NOT c.relispartition AND a.attname = ANY($1::text[])
	  AND n.nspname <> 'information_schema' AND left(n.nspname, 3) <> 'pg_'
	ORDER BY object, a.attname`;

const POLICY_COLUMNS_SQL = `
	SELECT format('%I.%I', n.nspname, c.relname) AS object, n.nspname AS schema, c.relname AS table,
	       pol.polname AS policy, pol.polpermissive AS permissive, pol.polcmd::text AS command,
	       coalesce(array_agg(rn.nspname ORDER BY rn.nspname, rc.relname, ra.attname) FILTER (WHERE ra.attname IS NOT NULL), '{}') AS schemas,
	       coalesce(array_agg(rc.relname ORDER BY rn.nspname, rc.relname, ra.attname) FILTER (WHERE ra.attname IS NOT NULL), '{}') AS tables,
	       coalesce(array_agg(ra.attname ORDER BY rn.nspname, rc.relname, ra.attname) FILTER (WHERE ra.attname IS NOT NULL), '{}') AS columns
	FROM pg_catalog.pg_policy pol
	JOIN pg_catalog.pg_class c ON c.oid = pol.polrelid
	JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
	LEFT JOIN pg_catalog.pg_depend d ON d.classid = 'pg_catalog.pg_policy'::regclass AND d.objid = pol.oid
	     AND d.refclassid = 'pg_catalog.pg_class'::regclass AND d.refobjsubid > 0
	LEFT JOIN pg_catalog.pg_attribute ra ON ra.attrelid = d.refobjid AND ra.attnum = d.refobjsubid
	LEFT JOIN pg_catalog.pg_class rc ON rc.oid = d.refobjid
	LEFT JOIN pg_catalog.pg_namespace rn ON rn.oid = rc.relnamespace
	WHERE format('%I.%I', n.nspname, c.relname) = ANY($1::text[])
	GROUP BY n.nspname, c.relname, pol.polname, pol.polpermissive, pol.polcmd
	ORDER BY object, policy`;

export async function tenantTablesWithoutRls(tx: Tx, tenantColumns: string[]): Promise<SecurityFinding[]> {
	const tables = await tenantTables(tx, tenantColumns);

	return tables.filter((table) => !table.rls).map(withoutRlsFinding);
}

export async function tenantPolicyDrift(tx: Tx, tenantColumns: string[]): Promise<SecurityFinding[]> {
	const guarded = (await tenantTables(tx, tenantColumns)).filter((table) => table.rls && table.policies > 0);

	if (guarded.length === 0) return [];

	const rows = await tx.rows(POLICY_COLUMNS_SQL, [textArray(guarded.map((table) => table.object))]);
	const policies = rows.map(policyColumns);

	return guarded.flatMap((table) => driftFindings(table, policies, tenantColumns));
}

async function tenantTables(tx: Tx, tenantColumns: string[]): Promise<TenantTable[]> {
	const rows = await tx.rows(TENANT_COLUMNS_SQL, [textArray(tenantColumnNames(tenantColumns))]);
	const tables = new Map<string, TenantTable>();

	for (const row of rows.filter((candidate) => isTenantRow(candidate, tenantColumns))) {
		const object = str(row, "object");
		const known = tables.get(object);

		if (known) known.columns.push(str(row, "column"));
		else tables.set(object, tenantTable(row));
	}

	return [...tables.values()].sort((a, b) => compareText(a.object, b.object));
}

function isTenantRow(row: JsonObject, tenantColumns: string[]): boolean {
	return isTenantColumn(tenantColumns, {
		schema: str(row, "schema"),
		table: str(row, "table"),
		column: str(row, "column"),
	});
}

function tenantTable(row: JsonObject): TenantTable {
	return {
		object: str(row, "object"),
		columns: [str(row, "column")],
		rls: bool(row, "rls"),
		policies: num(row, "policies"),
	};
}

function withoutRlsFinding(table: TenantTable): SecurityFinding {
	const unenforced = table.policies > 0 ? [`${table.policies} policies not enforced`] : [];

	return securityFinding("tenant_table_without_rls", table.object, [...table.columns, ...unenforced].join(", "));
}

function policyColumns(row: JsonObject): PolicyColumns {
	const schemas = strList(row, "schemas");
	const tables = strList(row, "tables");
	const ownTable = { schema: str(row, "schema"), table: str(row, "table") };

	return {
		object: str(row, "object"),
		policy: str(row, "policy"),
		permissive: bool(row, "permissive"),
		command: str(row, "command"),
		refs: strList(row, "columns").map((column, index) => {
			const ref = { schema: schemas[index] ?? "", table: tables[index] ?? "", column };

			return { ...ref, own: ref.schema === ownTable.schema && ref.table === ownTable.table };
		}),
	};
}

function driftFindings(table: TenantTable, policies: PolicyColumns[], tenantColumns: string[]): SecurityFinding[] {
	const own = policies.filter((policy) => policy.object === table.object);
	const gates = own.filter((policy) => !policy.permissive && isolatesTenant(policy, tenantColumns));
	const opening = own.filter(
		(policy) =>
			policy.permissive &&
			!isolatesTenant(policy, tenantColumns) &&
			!gates.some((gate) => gate.command === ALL_COMMANDS || gate.command === policy.command),
	);

	if (opening.length === 0) return [];

	const names = opening.map((policy) => policy.policy).join(", ");

	return [securityFinding("rls_policy_tenant_drift", table.object, `${table.columns.join(", ")}; policies ${names}`)];
}

function isolatesTenant(policy: PolicyColumns, tenantColumns: string[]): boolean {
	const tenantRefs = policy.refs.filter((ref) => isTenantColumn(tenantColumns, ref));
	const correlated = policy.refs.some((ref) => ref.own);

	return tenantRefs.some((ref) => ref.own) || (tenantRefs.length > 0 && correlated);
}

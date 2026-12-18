import type { CatalogSecurityRuleId } from "@packages/contract/rule-ids";
import { UsageError } from "@packages/kit/errors";
import { bool, type JsonObject, str, strList } from "@packages/kit/values";
import { textArray } from "@packages/pg/catalog";
import type { Tx } from "@packages/pg/connection";
import {
	EXTERNAL_ACCESS_EXTENSIONS,
	PROTECTED_VALUE_MARKERS,
	type SecurityFinding,
	securityFinding,
} from "../domain/security-rules.ts";
import { tenantPolicyDrift, tenantTablesWithoutRls } from "./tenant-rls-findings.ts";

export interface SecurityInput {
	appRole: string | undefined;
	sensitiveColumns: string[];
	tenantColumns: string[];
}

interface NotChecked {
	rules: CatalogSecurityRuleId[];
	reason: string;
}

export interface SecurityAudit {
	appRole: string | null;
	findings: SecurityFinding[];
	notChecked: NotChecked[];
}

interface SecurityCheck {
	rules: CatalogSecurityRuleId[];
	catalogs: string[];
	needsRole: boolean;
	needsTenant: boolean;
	read(tx: Tx, input: SecurityInput): Promise<SecurityFinding[]>;
}

const NO_ROLE_REASON = "no app role given: pass --app-role or set security.appRole in khazad.config.ts";

const NO_TENANT_REASON = "no tenant column given: pass --tenant-column or set tenantColumns in khazad.config.ts";

export async function readSecurityAudit(tx: Tx, input: SecurityInput): Promise<SecurityAudit> {
	const unreadable = await unreadableCatalogs(tx);

	if (input.appRole && !unreadable.has("pg_catalog.pg_roles")) await assertRoleExists(tx, input.appRole);

	const user = await currentUser(tx);
	const findings: SecurityFinding[] = [];
	const notChecked: NotChecked[] = [];

	for (const check of CHECKS) {
		const skipped = skipReason(check, input, unreadable, user);

		if (skipped) notChecked.push({ rules: check.rules, reason: skipped });
		else findings.push(...(await check.read(tx, input)));
	}

	return { appRole: input.appRole ?? null, findings, notChecked };
}

function skipReason(
	check: SecurityCheck,
	input: SecurityInput,
	unreadable: Set<string>,
	user: string,
): string | undefined {
	if (check.needsRole && !input.appRole) return NO_ROLE_REASON;

	if (check.needsTenant && input.tenantColumns.length === 0) return NO_TENANT_REASON;

	const blocked = check.catalogs.filter((catalog) => unreadable.has(catalog));

	if (blocked.length === 0) return undefined;

	return `${user} cannot read ${blocked.join(", ")}: grant SELECT on it or run as a role that can`;
}

async function unreadableCatalogs(tx: Tx): Promise<Set<string>> {
	const catalogs = [...new Set(CHECKS.flatMap((check) => check.catalogs))];
	const rows = await tx.rows(
		"SELECT c AS catalog FROM unnest($1::text[]) c WHERE NOT has_table_privilege(c, 'SELECT')",
		[textArray(catalogs)],
	);

	return new Set(rows.map((row) => str(row, "catalog")));
}

async function currentUser(tx: Tx): Promise<string> {
	const [row] = await tx.rows("SELECT current_user::text AS name");

	return row ? str(row, "name") : "the current role";
}

async function assertRoleExists(tx: Tx, role: string): Promise<void> {
	const rows = await tx.rows("SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = $1", [role]);

	if (rows.length === 0) throw new UsageError(`--app-role ${role}: no such role on this server.`);
}

async function roleAttributeFindings(tx: Tx, input: SecurityInput): Promise<SecurityFinding[]> {
	const role = input.appRole ?? "";
	const [row] = await tx.rows(
		`SELECT rolsuper, rolbypassrls, rolcreaterole, rolcreatedb FROM pg_catalog.pg_roles WHERE rolname = $1`,
		[role],
	);

	if (!row) return [];

	return [
		...(bool(row, "rolsuper") ? [securityFinding("app_role_superuser", role)] : []),
		...(bool(row, "rolbypassrls") ? [securityFinding("app_role_bypass_rls", role)] : []),
		...creationFindings(role, row),
	];
}

function creationFindings(role: string, row: JsonObject): SecurityFinding[] {
	const granted = [
		...(bool(row, "rolcreaterole") ? ["CREATEROLE"] : []),
		...(bool(row, "rolcreatedb") ? ["CREATEDB"] : []),
	];

	return granted.length === 0 ? [] : [securityFinding("app_role_create_privileges", role, granted.join(", "))];
}

async function objectFindings(
	tx: Tx,
	rule: CatalogSecurityRuleId,
	sql: string,
	params: unknown[] = [],
): Promise<SecurityFinding[]> {
	const rows = await tx.rows(sql, params);

	return rows.map((row) => securityFinding(rule, str(row, "object"), detailOf(row)));
}

function detailOf(row: JsonObject): string | undefined {
	const detail = strList(row, "detail");

	return detail.length === 0 ? undefined : detail.join(", ");
}

const USER_SCHEMA = (alias: string) =>
	`${alias}.nspname <> 'information_schema' AND left(${alias}.nspname, 3) <> 'pg_'`;

const NOT_EXTENSION_MEMBER = (catalog: string, oid: string) =>
	`NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend e
	             WHERE e.classid = '${catalog}'::regclass AND e.objid = ${oid} AND e.deptype = 'e')`;

const OWNED_RLS_TABLES_SQL = `
	SELECT format('%I.%I', n.nspname, c.relname) AS object
	FROM pg_catalog.pg_class c
	JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
	WHERE c.relkind IN ('r', 'p') AND c.relrowsecurity AND NOT c.relforcerowsecurity
	  AND pg_has_role($1::name, c.relowner, 'USAGE') AND ${USER_SCHEMA("n")}
	ORDER BY object`;

const SCHEMA_CREATE_TO_PUBLIC_SQL = `
	SELECT quote_ident(n.nspname) AS object
	FROM pg_catalog.pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
	WHERE a.grantee = 0 AND a.privilege_type = 'CREATE' AND ${USER_SCHEMA("n")}
	ORDER BY object`;

const PUBLIC_TABLE_GRANT_SQL = `
	SELECT format('%I.%I', n.nspname, c.relname) AS object,
	       array_agg(DISTINCT a.privilege_type ORDER BY a.privilege_type) AS detail
	FROM pg_catalog.pg_class c
	JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace,
	     aclexplode(c.relacl) a
	WHERE a.grantee = 0 AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S') AND ${USER_SCHEMA("n")}
	  AND ${NOT_EXTENSION_MEMBER("pg_class", "c.oid")}
	GROUP BY n.nspname, c.relname
	ORDER BY object`;

const PUBLIC_DEFAULT_PRIVILEGES_SQL = `
	SELECT format('default privileges of %I on %s in %s', pg_get_userbyid(d.defaclrole),
	              CASE d.defaclobjtype WHEN 'r' THEN 'tables' ELSE 'sequences' END,
	              coalesce('schema ' || quote_ident(n.nspname), 'every schema')) AS object,
	       array_agg(DISTINCT a.privilege_type ORDER BY a.privilege_type) AS detail
	FROM pg_catalog.pg_default_acl d
	LEFT JOIN pg_catalog.pg_namespace n ON n.oid = d.defaclnamespace,
	     aclexplode(d.defaclacl) a
	WHERE a.grantee = 0 AND d.defaclobjtype IN ('r', 'S')
	GROUP BY d.defaclrole, d.defaclobjtype, n.nspname
	ORDER BY object`;

const DEFINER_WITHOUT_SEARCH_PATH_SQL = `
	SELECT format('%I.%I(%s)', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid)) AS object
	FROM pg_catalog.pg_proc p
	JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
	WHERE p.prosecdef AND ${USER_SCHEMA("n")} AND ${NOT_EXTENSION_MEMBER("pg_proc", "p.oid")}
	  AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, '{}')) s WHERE s LIKE 'search!_path=%' ESCAPE '!')
	  AND EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
	              WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')
	ORDER BY object`;

const FUNCTIONS_IN_WRITABLE_SCHEMA_SQL = `
	SELECT quote_ident(n.nspname) AS object, ARRAY['functions: ' || count(*)] AS detail
	FROM pg_catalog.pg_namespace n
	JOIN pg_catalog.pg_proc p ON p.pronamespace = n.oid
	WHERE has_schema_privilege($1::name, n.oid, 'CREATE') AND ${USER_SCHEMA("n")}
	  AND ${NOT_EXTENSION_MEMBER("pg_proc", "p.oid")}
	GROUP BY n.nspname
	ORDER BY object`;

const EXTERNAL_ACCESS_SQL = `
	SELECT 'extension ' || extname AS object FROM pg_catalog.pg_extension WHERE extname = ANY($1::text[])
	UNION ALL
	SELECT 'language ' || lanname FROM pg_catalog.pg_language WHERE lanispl AND NOT lanpltrusted
	ORDER BY object`;

const SENSITIVE_COLUMNS_SQL = `
	SELECT format('%I.%I.%I', n.nspname, c.relname, a.attname) AS object, ARRAY[format_type(a.atttypid, a.atttypmod)] AS detail
	FROM pg_catalog.pg_attribute a
	JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
	JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
	JOIN pg_catalog.pg_type t ON t.oid = a.atttypid
	WHERE c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped AND t.typcategory = 'S'
	  AND ${USER_SCHEMA("n")} AND ${NOT_EXTENSION_MEMBER("pg_class", "c.oid")}
	  AND EXISTS (SELECT 1 FROM unnest($1::text[]) m WHERE strpos(lower(a.attname), lower(m)) > 0)
	  AND NOT EXISTS (SELECT 1 FROM unnest($2::text[]) m WHERE strpos(lower(a.attname), m) > 0)
	ORDER BY object`;

const RLS_WITHOUT_POLICY_SQL = `
	SELECT format('%I.%I', n.nspname, c.relname) AS object
	FROM pg_catalog.pg_class c
	JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
	WHERE c.relkind IN ('r', 'p') AND c.relrowsecurity AND ${USER_SCHEMA("n")}
	  AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policy p WHERE p.polrelid = c.oid)
	  AND ${NOT_EXTENSION_MEMBER("pg_class", "c.oid")}
	ORDER BY object`;

const TENANT_CATALOGS = [
	"pg_catalog.pg_class",
	"pg_catalog.pg_namespace",
	"pg_catalog.pg_attribute",
	"pg_catalog.pg_policy",
];

const CHECKS: SecurityCheck[] = [
	{
		rules: ["app_role_superuser", "app_role_bypass_rls", "app_role_create_privileges"],
		catalogs: ["pg_catalog.pg_roles"],
		needsRole: true,
		needsTenant: false,
		read: roleAttributeFindings,
	},
	{
		rules: ["app_role_owns_rls_table"],
		catalogs: ["pg_catalog.pg_class", "pg_catalog.pg_namespace"],
		needsRole: true,
		needsTenant: false,
		read: (tx, input) => objectFindings(tx, "app_role_owns_rls_table", OWNED_RLS_TABLES_SQL, [input.appRole]),
	},
	{
		rules: ["schema_create_to_public"],
		catalogs: ["pg_catalog.pg_namespace"],
		needsRole: false,
		needsTenant: false,
		read: (tx) => objectFindings(tx, "schema_create_to_public", SCHEMA_CREATE_TO_PUBLIC_SQL),
	},
	{
		rules: ["public_table_grant"],
		catalogs: ["pg_catalog.pg_class", "pg_catalog.pg_namespace", "pg_catalog.pg_depend"],
		needsRole: false,
		needsTenant: false,
		read: (tx) => objectFindings(tx, "public_table_grant", PUBLIC_TABLE_GRANT_SQL),
	},
	{
		rules: ["public_default_privileges"],
		catalogs: ["pg_catalog.pg_default_acl", "pg_catalog.pg_namespace"],
		needsRole: false,
		needsTenant: false,
		read: (tx) => objectFindings(tx, "public_default_privileges", PUBLIC_DEFAULT_PRIVILEGES_SQL),
	},
	{
		rules: ["security_definer_search_path"],
		catalogs: ["pg_catalog.pg_proc", "pg_catalog.pg_namespace", "pg_catalog.pg_depend"],
		needsRole: false,
		needsTenant: false,
		read: (tx) => objectFindings(tx, "security_definer_search_path", DEFINER_WITHOUT_SEARCH_PATH_SQL),
	},
	{
		rules: ["function_in_writable_schema"],
		catalogs: ["pg_catalog.pg_proc", "pg_catalog.pg_namespace", "pg_catalog.pg_depend"],
		needsRole: true,
		needsTenant: false,
		read: (tx, input) =>
			objectFindings(tx, "function_in_writable_schema", FUNCTIONS_IN_WRITABLE_SCHEMA_SQL, [input.appRole]),
	},
	{
		rules: ["external_access_extension"],
		catalogs: ["pg_catalog.pg_extension", "pg_catalog.pg_language"],
		needsRole: false,
		needsTenant: false,
		read: (tx) =>
			objectFindings(tx, "external_access_extension", EXTERNAL_ACCESS_SQL, [textArray(EXTERNAL_ACCESS_EXTENSIONS)]),
	},
	{
		rules: ["sensitive_column_plain_text"],
		catalogs: [
			"pg_catalog.pg_attribute",
			"pg_catalog.pg_class",
			"pg_catalog.pg_namespace",
			"pg_catalog.pg_type",
			"pg_catalog.pg_depend",
		],
		needsRole: false,
		needsTenant: false,
		read: (tx, input) =>
			objectFindings(tx, "sensitive_column_plain_text", SENSITIVE_COLUMNS_SQL, [
				textArray(input.sensitiveColumns),
				textArray(PROTECTED_VALUE_MARKERS),
			]),
	},
	{
		rules: ["tenant_table_without_rls"],
		catalogs: TENANT_CATALOGS,
		needsRole: false,
		needsTenant: true,
		read: (tx, input) => tenantTablesWithoutRls(tx, input.tenantColumns),
	},
	{
		rules: ["rls_enabled_without_policy"],
		catalogs: ["pg_catalog.pg_class", "pg_catalog.pg_namespace", "pg_catalog.pg_policy", "pg_catalog.pg_depend"],
		needsRole: false,
		needsTenant: false,
		read: (tx) => objectFindings(tx, "rls_enabled_without_policy", RLS_WITHOUT_POLICY_SQL),
	},
	{
		rules: ["rls_policy_tenant_drift"],
		catalogs: [...TENANT_CATALOGS, "pg_catalog.pg_depend"],
		needsRole: false,
		needsTenant: true,
		read: (tx, input) => tenantPolicyDrift(tx, input.tenantColumns),
	},
];

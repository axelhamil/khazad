import type { CatalogSecurityRuleId } from "@packages/contract/rule-ids";

type SecurityScope = "schema" | "environment";

export interface SecurityFinding {
	rule: CatalogSecurityRuleId;
	node: string;
	path: "";
	costMs: 0;
	buffers: 0;
	numbers: Record<string, number>;
	hint: string;
	scope: SecurityScope;
}

export const DEFAULT_SENSITIVE_COLUMNS = ["password", "token", "secret", "api_key"];

export const PROTECTED_VALUE_MARKERS = ["hash", "digest", "encrypt", "cipher"];

export const EXTERNAL_ACCESS_EXTENSIONS = ["dblink", "postgres_fdw", "file_fdw"];

const ENVIRONMENT_NOTE = "a fact of this server: check the prod role and settings by hand";

const SCHEMA_NOTE = "follows the migrations to prod";

const SCOPES: Record<CatalogSecurityRuleId, SecurityScope> = {
	app_role_superuser: "environment",
	app_role_bypass_rls: "environment",
	app_role_create_privileges: "environment",
	app_role_owns_rls_table: "environment",
	schema_create_to_public: "environment",
	public_table_grant: "schema",
	public_default_privileges: "schema",
	security_definer_search_path: "schema",
	function_in_writable_schema: "environment",
	external_access_extension: "schema",
	sensitive_column_plain_text: "schema",
	tenant_table_without_rls: "schema",
	rls_enabled_without_policy: "schema",
	rls_policy_tenant_drift: "schema",
};

const ADVICE: Record<CatalogSecurityRuleId, string> = {
	app_role_superuser: "superuser skips every privilege and RLS policy: connect the app with a NOSUPERUSER role",
	app_role_bypass_rls: "BYPASSRLS makes every policy moot for the app: ALTER ROLE ... NOBYPASSRLS",
	app_role_create_privileges: "the app can create roles or databases: ALTER ROLE ... NOCREATEROLE NOCREATEDB",
	app_role_owns_rls_table:
		"the owner skips the RLS policies of its table: ALTER TABLE ... FORCE ROW LEVEL SECURITY, or own it by another role",
	schema_create_to_public:
		"any role can create objects that shadow yours: REVOKE CREATE ON SCHEMA ... FROM PUBLIC (the PostgreSQL 15 default)",
	public_table_grant: "every role, present and future, holds these privileges: REVOKE ... FROM PUBLIC",
	public_default_privileges:
		"every new table or sequence is granted to every role: ALTER DEFAULT PRIVILEGES ... REVOKE ... FROM PUBLIC",
	security_definer_search_path:
		"any role can run it with its owner's rights and hijack its unqualified names: add SET search_path = pg_catalog, pg_temp, or REVOKE EXECUTE FROM PUBLIC",
	function_in_writable_schema:
		"the app role can create objects next to these functions and shadow or overload what they call: REVOKE CREATE from it",
	external_access_extension:
		"the database can reach the network, the server's files or run unsandboxed code: drop it unless the app needs it",
	sensitive_column_plain_text: "a secret stored as plain text: store a hash or encrypt it (pgcrypto, app side)",
	tenant_table_without_rls:
		"a tenant table without row level security: one query that forgets its tenant filter reads every tenant, ENABLE ROW LEVEL SECURITY and add a policy on the tenant column",
	rls_enabled_without_policy:
		"row level security on, no policy: every role but the owner and BYPASSRLS roles reads nothing, add the policy or disable RLS on purpose",
	rls_policy_tenant_drift:
		"no policy of this tenant table reads a tenant column: the policies do not isolate tenants, filter on the tenant column (or a parent's) in USING and WITH CHECK",
};

export function securityFinding(rule: CatalogSecurityRuleId, object: string, detail?: string): SecurityFinding {
	const scope = SCOPES[rule];
	const facts = detail ? `${object} (${detail})` : object;

	return {
		rule,
		node: object,
		path: "",
		costMs: 0,
		buffers: 0,
		numbers: {},
		hint: `${facts}: ${ADVICE[rule]}; ${scope === "schema" ? SCHEMA_NOTE : ENVIRONMENT_NOTE}`,
		scope,
	};
}

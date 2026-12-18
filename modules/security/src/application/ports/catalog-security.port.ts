import type { CommandResult } from "@packages/contract/outputs";
import type { Session } from "@packages/pg/connection";

type SecurityAudit = NonNullable<CommandResult<"audit">["security"]>;

/**
 * What the catalog audit is asked: the role the app connects as, the column name fragments of secrets
 * ([] for the defaults) and the tenant columns of the RLS checks ([] skips them).
 */
export interface CatalogSecurityInput {
	appRole: string | undefined;
	sensitiveColumns: string[];
	tenantColumns: string[];
}

/** The security posture read from the catalog, as `audit --security` reports it. */
export interface CatalogSecurity {
	/** Reads it in one read only transaction of `session`; a role that does not exist is a usage error. */
	read(session: Session, input: CatalogSecurityInput): Promise<SecurityAudit>;
}

import type { CommandResult } from "@packages/contract/outputs";
import type { Session } from "@packages/pg/connection";

type SecurityAudit = NonNullable<CommandResult<"audit">["security"]>;

export interface CatalogSecurityInput {
	appRole: string | undefined;
	sensitiveColumns: string[];
	tenantColumns: string[];
}

export interface CatalogSecurity {
	read(session: Session, input: CatalogSecurityInput): Promise<SecurityAudit>;
}

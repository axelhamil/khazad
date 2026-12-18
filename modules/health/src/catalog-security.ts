import type { Session } from "@packages/pg/connection";
import { DEFAULT_SENSITIVE_COLUMNS } from "./domain/security-rules.ts";
import { readSecurityAudit, type SecurityAudit, type SecurityInput } from "./infrastructure/security-findings.ts";

/**
 * The catalog security audit of `audit --security`, for the `security` command: one read only
 * transaction; an empty `sensitiveColumns` takes the defaults.
 */
export const catalogSecurity = {
	read: (session: Session, input: SecurityInput): Promise<SecurityAudit> =>
		session.transaction("read", (tx) =>
			readSecurityAudit(tx, {
				...input,
				sensitiveColumns: input.sensitiveColumns.length > 0 ? input.sensitiveColumns : DEFAULT_SENSITIVE_COLUMNS,
			}),
		),
};

/**
 * Why a khazad run failed: `usage` for bad arguments or input, `unsafe_target` when the guard refuses
 * the database, `database` when the server is unreachable or rejects a statement, `runtime` otherwise.
 * Contract: the entry point maps each kind to one exit code and prints it in the `--json` error.
 */
export const ERROR_KINDS = ["usage", "unsafe_target", "database", "runtime"] as const;

/** One of `ERROR_KINDS`, carried by every `KhazadError`. */
export type ErrorKind = (typeof ERROR_KINDS)[number];

/**
 * Error meant for the person or agent running khazad: its message says what went wrong and what to do.
 * The entry point prints it without a stack trace; its `kind` picks the exit code (`runtime` here).
 */
export class KhazadError extends Error {
	override readonly name: string = "KhazadError";
	readonly kind: ErrorKind = "runtime";
}

/** Bad arguments or input (missing argument, malformed option value, SQL khazad cannot run): exit 2. */
export class UsageError extends KhazadError {
	override readonly name = "UsageError";
	override readonly kind = "usage";
}

/**
 * The guard refused the database: exit 3. Its URL is not local or is named like prod, staging or a cloud (no
 * connection opened), or the server it leads to shows it is live or managed (nothing of the user ran on it).
 */
export class UnsafeTargetError extends KhazadError {
	override readonly name = "UnsafeTargetError";
	override readonly kind = "unsafe_target";
}

/** The database is unreachable or failed a statement khazad needs: exit 4. */
export class DatabaseError extends KhazadError {
	override readonly name = "DatabaseError";
	override readonly kind = "database";
}

/**
 * Kind of any thrown value: a KhazadError carries its own, a server error with a SQLSTATE is `database`,
 * anything else `runtime`. Contract: never throws.
 */
export function errorKind(error: unknown): ErrorKind {
	if (error instanceof KhazadError) return error.kind;

	return sqlstateOf(error) ? "database" : "runtime";
}

/**
 * Turns any thrown value into a readable message, keeping the SQLSTATE of server errors.
 * Contract: never throws, always returns a non-empty string.
 */
export function describeError(error: unknown): string {
	if (error instanceof KhazadError) return error.message;

	if (!(error instanceof Error)) return String(error);

	const sqlstate = sqlstateOf(error);

	return sqlstate ? `${error.message} (SQLSTATE ${sqlstate})` : error.message;
}

/**
 * SQLSTATE of a server error, also when a KhazadError wraps it as its `cause` (`42P01` for a missing
 * relation). Contract: never throws, undefined for anything that is not a server error.
 */
export function sqlstateOf(error: unknown): string | undefined {
	if (!(error instanceof Error)) return undefined;

	if ("errno" in error && typeof error.errno === "string") return error.errno;

	return error instanceof KhazadError ? sqlstateOf(error.cause) : undefined;
}

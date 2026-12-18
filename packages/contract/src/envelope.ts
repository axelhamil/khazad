import { z } from "zod";
import { type CommandName, outputSchemas } from "./outputs.ts";

/**
 * Version of the `--json` contract. Contract: removing, renaming or retyping a key bumps it; adding an
 * optional key or a rule id does not, so consumers must ignore keys they do not know.
 */
export const SCHEMA_VERSION = 1 as const;

/**
 * Why a run failed: `usage` for bad arguments or input (exit 2), `unsafe_target` when the guard refuses
 * the URL (exit 3), `database` or `runtime` for any other failure (exit 4), with the human message.
 */
export const ErrorSchema = z
	.strictObject({
		code: z.enum(["usage", "unsafe_target", "database", "runtime"]),
		message: z.string(),
	})
	.meta({ id: "Error" });

const ConnectionSchema = z.strictObject({ url: z.string(), source: z.string() }).meta({ id: "Connection" });

const ServerSchema = z.strictObject({ version: z.string(), versionNum: z.number() }).meta({ id: "Server" });

/**
 * Every `--json` document: the contract version, the command, whether it succeeded, the masked
 * database URL and server version when a session was opened, the error when it failed, and the
 * command `result` (`null` on failure), described per command by `outputSchemas`.
 */
export const EnvelopeSchema = z.strictObject({
	schemaVersion: z.literal(SCHEMA_VERSION),
	command: z.string(),
	ok: z.boolean(),
	connection: ConnectionSchema.optional(),
	server: ServerSchema.optional(),
	error: ErrorSchema.optional(),
	result: z.unknown(),
});

/** One `--json` document once `parseEnvelope` accepted it. */
export type Envelope = z.infer<typeof EnvelopeSchema>;

/** What a successful envelope reads from a database session: its masked origin and server version. */
export interface EnvelopeSession {
	origin: { url: string; source: string };
	capabilities: { version: string; versionNum: number };
}

function isCommandName(name: string): name is CommandName {
	return Object.hasOwn(outputSchemas, name);
}

/** The two document shapes of a command: success with its result, failure with an error and a null result. */
function documentsOf(command: CommandName) {
	const base = {
		schemaVersion: z.literal(SCHEMA_VERSION),
		command: z.literal(command),
		connection: ConnectionSchema.optional(),
		server: ServerSchema.optional(),
	};

	return {
		success: z.strictObject({ ...base, ok: z.literal(true), result: outputSchemas[command] }),
		failure: z.strictObject({ ...base, ok: z.literal(false), error: ErrorSchema, result: z.null() }),
	};
}

/**
 * The envelope of a successful run, as printed on stdout and written by `investigate --out --json`.
 * Contract: `connection` and `server` only when a session was opened.
 */
export function successEnvelope(command: string, result: unknown, session: EnvelopeSession | undefined): Envelope {
	return {
		schemaVersion: SCHEMA_VERSION,
		command,
		ok: true,
		connection: session?.origin,
		server: session
			? { version: session.capabilities.version, versionNum: session.capabilities.versionNum }
			: undefined,
		result,
	};
}

/**
 * The envelope of a failed run, printed on stdout with `--json` while the human message goes to stderr.
 * Contract: `ok` false, `result` null, no `connection` nor `server`.
 */
export function failureEnvelope(command: string, error: z.infer<typeof ErrorSchema>): Envelope {
	return { schemaVersion: SCHEMA_VERSION, command, ok: false, error, result: null };
}

/**
 * Validates a `--json` document: the envelope, then the success or failure shape of its command, the
 * same shapes the JSON Schema snapshot describes.
 * Contract: throws on any drift (other `schemaVersion`, unknown command or key, result off its schema,
 * a success with an error or a null result, a failure without an error); returns the parsed document.
 */
export function parseEnvelope(input: unknown): Envelope {
	const envelope = EnvelopeSchema.parse(input);

	if (!isCommandName(envelope.command)) throw new Error(`unknown command "${envelope.command}" in the envelope`);

	const { success, failure } = documentsOf(envelope.command);

	return (envelope.ok ? success : failure).parse(input);
}

/**
 * JSON Schema (draft 2020-12) of every `--json` document, a success and a failure branch per command,
 * as committed in `schema/khazad-output.schema.json`. Deterministic: the same schemas give the same object.
 */
export function outputJsonSchema(): Record<string, unknown> {
	const documents = Object.keys(outputSchemas)
		.filter(isCommandName)
		.flatMap((command) => {
			const { success, failure } = documentsOf(command);

			return [success, failure];
		});

	return z.toJSONSchema(z.union(documents).meta({ title: "khazad --json output", version: SCHEMA_VERSION }), {
		io: "input",
	});
}

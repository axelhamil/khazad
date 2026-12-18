import type { z } from "zod";
import type { OptionFile } from "./khazad-process.ts";
import type { Project } from "./project.ts";

/** What tool inputs add to a khazad run; `queries` are the SQL statements among them, to spot a write. */
export interface Invocation {
	args: string[];
	files: OptionFile[];
	queries: string[];
	stdin?: string;
}

/**
 * One input of a tool and what it feeds in the CLI: an option (without dashes) or a positional argument.
 * `check:surfaces` reads `feeds` to prove that every option of an exposed command is a tool input or is left out for
 * a written reason, and that every argument built here exists.
 */
export interface ToolInput {
	schema: z.ZodType;
	feeds: { option: string } | { positional: string };
	required: boolean;
	encode(value: unknown, project: Project): Partial<Invocation>;
}

function input<T>(
	feeds: ToolInput["feeds"],
	schema: z.ZodType<T>,
	encode: (value: T, project: Project) => Partial<Invocation>,
): ToolInput {
	return { schema, feeds, required: false, encode: (value, project) => encode(schema.parse(value), project) };
}

/** The same input, which a call cannot leave out. */
export function required(optional: ToolInput): ToolInput {
	return { ...optional, required: true };
}

/** The query: sent on stdin, where the CLI reads what `option` would carry, so it never shows in a process list. */
export function onStdin(option: string, schema: z.ZodType<string>): ToolInput {
	return input({ option }, schema, (sql) => ({ stdin: sql, queries: [sql] }));
}

/** Another query, handed over in a private temporary file. */
export function asQueryFile(option: string, schema: z.ZodType<string>): ToolInput {
	return input({ option }, schema, (sql) => ({ files: [{ option, text: sql }], queries: [sql] }));
}

/** SQL texts that are not queries (index DDL), each in a private temporary file. */
export function asFiles(option: string, schema: z.ZodType<string[]>): ToolInput {
	return input({ option }, schema, (texts) => ({ files: texts.map((text) => ({ option, text })) }));
}

/** `--option=value`, repeated for a list; glued with `=` so a value starting with dashes is never read as an option. */
export function asValue(option: string, schema: z.ZodType<string | number | string[]>): ToolInput {
	return input({ option }, schema, (value) => ({ args: [value].flat().map((item) => `--${option}=${item}`) }));
}

/** `--option=<json>` of the value. */
export function asJson(option: string, schema: z.ZodType<unknown>): ToolInput {
	return input({ option }, schema, (value) => ({ args: [`--${option}=${JSON.stringify(value)}`] }));
}

/** `--option=<json>` for each item of the list. */
export function asJsonList(option: string, schema: z.ZodType<unknown[]>): ToolInput {
	return input({ option }, schema, (items) => ({ args: items.map((item) => `--${option}=${JSON.stringify(item)}`) }));
}

/** `--option` when true. */
export function asFlag(option: string, schema: z.ZodType<boolean>): ToolInput {
	return input({ option }, schema, (value) => ({ args: value ? [`--${option}`] : [] }));
}

/** `--option=<absolute path>` of a directory of the project; throws on any other path. */
export function asDirectory(option: string, schema: z.ZodType<string>): ToolInput {
	return input({ option }, schema, (path, project) => ({ args: [`--${option}=${project.directory(path)}`] }));
}

/** The positional argument of the command, under the name its usage gives it. */
export function asPositional(positional: string, schema: z.ZodType<string>): ToolInput {
	return input({ positional }, schema, (value) => ({ args: [value] }));
}

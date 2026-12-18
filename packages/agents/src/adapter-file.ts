import { UsageError } from "@packages/kit/errors";
import { isObject, type JsonObject } from "@packages/kit/values";
import { YAML } from "bun";
import { MARKDOWN_MARKER } from "./generate.ts";

const ADAPTER = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/;

/** A Markdown adapter read back: its YAML frontmatter and its prompt, the generated marker line removed. */
export interface AdapterFile {
	header: JsonObject;
	prompt: string;
}

/**
 * Reads a Markdown adapter `khazad install` wrote, edited by hand or not, the only parser of these files.
 * Contract: the frontmatter is YAML, so a quoted value, a comment or a list reads as its harness reads it; throws a
 * UsageError naming the file (`name`) when it has none.
 */
export function parseAdapterFile(name: string, text: string): AdapterFile {
	const [, header = "", body = ""] = ADAPTER.exec(text) ?? [];
	const fields: unknown = YAML.parse(header);

	if (!isObject(fields)) throw new UsageError(`${name} has no frontmatter: run khazad install --force again.`);

	return { header: fields, prompt: body.replace(MARKDOWN_MARKER, "").trimStart() };
}

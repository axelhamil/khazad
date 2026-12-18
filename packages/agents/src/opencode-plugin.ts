import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { YAML } from "bun";
import { z } from "zod";
import { MARKDOWN_MARKER } from "./generate.ts";

const ARGUMENTS = "$ARGUMENTS";
const ADAPTER = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/;
const MODEL = /^([^/]+)\/([^#]+)(?:#(.+))?$/;

const AgentHeaderSchema = z.strictObject({
	description: z.string(),
	mode: z.literal("subagent"),
	model: z.string(),
	permissions: z
		.array(z.strictObject({ action: z.string(), resource: z.string(), effect: z.enum(["allow", "deny", "ask"]) }))
		.default([]),
});

const CommandHeaderSchema = z.strictObject({ description: z.string() });

/** One generated agent as the fields the OpenCode plugin API sets on an agent. */
export interface OpencodeAgent {
	name: string;
	description: string;
	mode: "subagent";
	model: { providerID: string; id: string; variant?: string };
	permissions: z.infer<typeof AgentHeaderSchema>["permissions"];
	system: string;
}

/** One generated slash command; `template` still holds `$ARGUMENTS`, see `expandCommand`. */
export interface OpencodeCommand {
	name: string;
	description: string;
	template: string;
}

/**
 * The agents of `generatedDir/opencode`, parsed from the same files `khazad install` copies, so the
 * plugin and the installed files can never differ. Throws on a file that does not have the generated shape.
 */
export function readOpencodeAgents(generatedDir: string): OpencodeAgent[] {
	return readAdapters(join(generatedDir, "opencode")).map(({ name, header, body }) => {
		const { model, ...fields } = AgentHeaderSchema.parse(header);

		return { name, ...fields, model: parseModel(model), system: body };
	});
}

/** The slash commands of `generatedDir/commands/opencode`, same contract as `readOpencodeAgents`. */
export function readOpencodeCommands(generatedDir: string): OpencodeCommand[] {
	return readAdapters(join(generatedDir, "commands", "opencode")).map(({ name, header, body }) => ({
		name,
		...CommandHeaderSchema.parse(header),
		template: body,
	}));
}

/** The prompt a command sends: `$ARGUMENTS` replaced by what the user typed, as OpenCode does for a command file. */
export function expandCommand(template: string, args: string): string {
	return template.replaceAll(ARGUMENTS, () => args);
}

function readAdapters(dir: string) {
	return readdirSync(dir)
		.filter((file) => file.endsWith(".md"))
		.sort()
		.map((file) => parseAdapter(join(dir, file)));
}

function parseAdapter(path: string) {
	const match = ADAPTER.exec(readFileSync(path, "utf8"));

	if (!match) throw new Error(`${path} has no frontmatter.`);

	const [, header = "", body = ""] = match;

	return { name: basename(path, ".md"), header: YAML.parse(header), body: body.replace(MARKDOWN_MARKER, "").trim() };
}

function parseModel(value: string): OpencodeAgent["model"] {
	const [, providerID, id, variant] = MODEL.exec(value) ?? [];

	if (!providerID || !id) throw new Error(`"${value}" is not a provider/model#variant reference.`);

	return variant ? { providerID, id, variant } : { providerID, id };
}

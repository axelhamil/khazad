import type { CommandSpec } from "./command.schema.ts";
import { CODEX_READ_ONLY, type GeneratedFile, type Harness, MARKDOWN_MARKER } from "./generate.ts";

const CLAUDE_OPENCODE_ARGUMENTS = "## Arguments\n\n$ARGUMENTS\n";
const CODEX_ARGUMENTS = "## Arguments\n\nThe text the user wrote after the skill name; none means the default above.\n";

const ADAPTERS: Record<Harness, (spec: CommandSpec, prompt: string) => GeneratedFile> = {
	claude: claudeCommand,
	opencode: opencodeCommand,
	codex: codexSkill,
};

/**
 * Builds the command of one harness from its spec and its neutral prompt: a Claude Code command
 * file, an OpenCode command file, a Codex skill (Codex custom prompts are deprecated in favor of
 * skills). Pure and deterministic, `check:agents` compares the bytes.
 */
export function generateCommandAdapter(spec: CommandSpec, prompt: string, harness: Harness): GeneratedFile {
	return ADAPTERS[harness](spec, prompt);
}

function claudeCommand(spec: CommandSpec, prompt: string): GeneratedFile {
	const header = [
		`description: ${JSON.stringify(spec.description)}`,
		spec.argumentHint ? `argument-hint: ${spec.argumentHint}` : undefined,
		"disable-model-invocation: true",
	];

	return {
		relativePath: `commands/claude/${spec.name}.md`,
		content: document(header, `${prompt}\n${CLAUDE_OPENCODE_ARGUMENTS}`),
	};
}

function opencodeCommand(spec: CommandSpec, prompt: string): GeneratedFile {
	const header = [`description: ${JSON.stringify(spec.description)}`];

	return {
		relativePath: `commands/opencode/${spec.name}.md`,
		content: document(header, `${prompt}\n${CLAUDE_OPENCODE_ARGUMENTS}`),
	};
}

function codexSkill(spec: CommandSpec, prompt: string): GeneratedFile {
	const header = [`name: ${spec.name}`, `description: ${JSON.stringify(spec.description)}`];
	const readOnly = spec.readOnlyCode ? `\n${CODEX_READ_ONLY}\n` : "";

	return {
		relativePath: `commands/codex/${spec.name}/SKILL.md`,
		content: document(header, `${prompt}${readOnly}\n${CODEX_ARGUMENTS}`),
	};
}

function document(header: (string | undefined)[], body: string): string {
	const frontmatter = header.filter((line) => line !== undefined).join("\n");

	return `---\n${frontmatter}\n---\n${MARKDOWN_MARKER}\n\n${body}`;
}

#!/usr/bin/env bun
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { entryArgv, findPackageRoot, packageVersion } from "@packages/agents/package-root";
import { khazadRunner } from "./khazad-process.ts";
import { openProject } from "./project.ts";
import { createServer } from "./server.ts";

const FORWARDED = ["url", "config", "timeout", "lock-timeout"] as const;

/** Starts the server on stdio with the options of `khazad mcp`, which has already checked them. */
async function serve(argv: string[]): Promise<void> {
	const { values } = parseArgs({
		args: argv,
		options: {
			"allow-writes": { type: "boolean" },
			project: { type: "string" },
			url: { type: "string" },
			config: { type: "string" },
			timeout: { type: "string" },
			"lock-timeout": { type: "string" },
		},
		strict: true,
	});
	const root = findPackageRoot(import.meta.dir);
	const project = openProject(values.project ?? ".");
	const server = createServer({
		version: packageVersion(root),
		allowWrites: values["allow-writes"] === true,
		project,
		run: khazadRunner({
			argv: entryArgv(root, "cli"),
			cwd: project.dir,
			options: FORWARDED.flatMap((name) => (values[name] ? [`--${name}=${values[name]}`] : [])),
		}),
	});

	await server.connect(new StdioServerTransport());
}

if (import.meta.main) await serve(Bun.argv.slice(2));

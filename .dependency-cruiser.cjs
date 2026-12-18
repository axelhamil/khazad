const { existsSync, readdirSync, readFileSync } = require("node:fs");
const { join } = require("node:path");

const MODULES = "^modules";
const LIBS = "^packages/";

function escapeRegExp(text) {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stringLeaves(value) {
	if (typeof value === "string") return [value];

	if (value === null || typeof value !== "object") return [];

	return Object.values(value).flatMap(stringLeaves);
}

/** The files each module lists in the `exports` of its package.json, read from the cruised tree. */
function listedModuleExports() {
	if (!existsSync("modules")) return [];

	return readdirSync("modules")
		.filter((name) => existsSync(join("modules", name, "package.json")))
		.flatMap((name) => {
			const manifest = JSON.parse(readFileSync(join("modules", name, "package.json"), "utf8"));

			return stringLeaves(manifest.exports ?? {}).map(
				(target) => `^modules/${escapeRegExp(name)}/${escapeRegExp(target.replace(/^\.\//, ""))}$`,
			);
		});
}

const MODULE_PUBLIC_LAYERS = [
	`${MODULES}/[^/]+/src/[^/]+\\.module\\.ts$`,
	`${MODULES}/[^/]+/src/application/ports/`,
	...listedModuleExports(),
];

module.exports = {
	forbidden: [
		{
			name: "no-cross-module-import",
			comment:
				"A module never reaches into another one: it declares the port it needs in application/ports/ and apps/cli binds it.",
			severity: "error",
			from: { path: `${MODULES}/([^/]+)/` },
			to: { path: `${MODULES}/([^/]+)/`, pathNot: `${MODULES}/$1/` },
		},
		{
			name: "modules-reach-packages-only",
			comment:
				"A module receives what the host owns through its ports: it never imports an app, bench, tools or infra.",
			severity: "error",
			from: { path: `${MODULES}/` },
			to: { path: "^(apps|bench|tools|infra)/" },
		},
		{
			name: "domain-is-pure",
			comment:
				"A module's domain/ imports its own domain/, @packages/kit and the import-free rule ids of the contract only: no session, no transaction, no command, no runtime built-in, no Zod.",
			severity: "error",
			from: { path: `${MODULES}/([^/]+)/src/domain/` },
			to: { pathNot: [`${MODULES}/$1/src/domain/`, `${LIBS}kit/src/`, `${LIBS}contract/src/rule-ids\\.ts$`] },
		},
		{
			name: "commands-are-the-top-layer",
			comment:
				"A command parses options and renders output over the module's services and infrastructure: a lower layer importing a command inverts the module. Only the module file and the root adapters (src/*.ts, bound to other modules' ports) compose commands.",
			severity: "error",
			from: { path: `${MODULES}/([^/]+)/src/(services|infrastructure|domain|application)/` },
			to: { path: `${MODULES}/$1/src/commands/` },
		},
		{
			name: "packages-import-no-module",
			comment: "packages/ is the technical kit: it never reaches a module, an app, bench or tools.",
			severity: "error",
			from: { path: LIBS },
			to: { path: `${MODULES}/|^(apps|bench|tools)/` },
		},
		{
			name: "bench-stays-outside-the-product",
			comment:
				"The planted defects harness measures the product from outside, through the CLI: it never imports a module or an app.",
			severity: "error",
			from: { path: "^bench/" },
			to: { path: `${MODULES}/|^apps/` },
		},
		{
			name: "apps-reach-module-exports-only",
			comment:
				"An app composes a module through its module file, its ports and the files its package.json exports; a relative path into its internals bypasses that contract.",
			severity: "error",
			from: { path: "^apps/" },
			to: { path: `${MODULES}/`, pathNot: MODULE_PUBLIC_LAYERS },
		},
		{
			name: "no-app-to-app",
			comment:
				"An app never imports another one: khazad.js and mcp.js ship as separate bundles and start each other as child processes (entryArgv of @packages/agents/package-root).",
			severity: "error",
			from: { path: "^apps/([^/]+)/" },
			to: { path: "^apps/([^/]+)/", pathNot: "^apps/$1/" },
		},
		{
			name: "mcp-server-drives-the-cli-only",
			comment:
				"apps/mcp runs the CLI as a child process, its only copy of the guard, the rollback and the exit codes: it never imports a module.",
			severity: "error",
			from: { path: "^apps/mcp/" },
			to: { path: `${MODULES}/` },
		},
		{
			name: "mcp-sdk-stays-in-apps-mcp",
			comment: "The MCP SDK is the dependency of the MCP server alone: anywhere else it would land in the CLI bundle.",
			severity: "error",
			from: { pathNot: ["^apps/mcp/", "^infra/", "node_modules"] },
			to: { path: "@modelcontextprotocol/" },
		},
		{
			name: "no-circular",
			comment:
				"A cycle between files of modules or packages makes their load order, and so their behaviour, accidental.",
			severity: "error",
			from: { path: [`${MODULES}/`, LIBS] },
			to: { circular: true, viaOnly: { dependencyTypesNot: ["type-only"] } },
		},
	],
	options: {
		doNotFollow: { path: "node_modules" },
		tsPreCompilationDeps: true,
		combinedDependencies: true,
		enhancedResolveOptions: {
			exportsFields: ["exports"],
			conditionNames: ["import", "default"],
		},
	},
};

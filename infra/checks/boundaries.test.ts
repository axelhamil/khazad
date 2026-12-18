import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cp, mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const REPO = join(import.meta.dir, "..", "..");
const FIXTURE = join(import.meta.dir, "__fixtures__", "boundaries");
const DEPCRUISE = join(REPO, "node_modules", ".bin", "depcruise");

interface Violation {
	from: string;
	to: string;
	rule: { name: string };
}

interface Dependency {
	resolved: string;
	couldNotResolve: boolean;
}

interface CruisedModule {
	source: string;
	dependencies: Dependency[];
}

interface CruiseResult {
	modules: CruisedModule[];
	summary: { violations: Violation[] };
}

/** depcruise on a cold CI runner takes several seconds, over bun test's 5 s default. */
const CRUISE_TIMEOUT_MS = 60_000;

let root = "";
let result: CruiseResult;

beforeAll(async () => {
	root = await mkdtemp(join(tmpdir(), "khazad-boundaries-"));
	await cp(FIXTURE, root, { recursive: true });
	await mkdir(join(root, "node_modules", "@modules"), { recursive: true });
	await symlink(join(root, "modules", "alpha"), join(root, "node_modules", "@modules", "alpha"));

	const run = Bun.spawnSync(
		[DEPCRUISE, "apps", "modules", "--config", join(REPO, ".dependency-cruiser.cjs"), "--output-type", "json"],
		{ cwd: root },
	);

	const output = run.stdout.toString();

	if (output === "") throw new Error(`depcruise produced no output (exit ${run.exitCode}): ${run.stderr.toString()}`);

	result = JSON.parse(output);
}, CRUISE_TIMEOUT_MS);

afterAll(async () => {
	await rm(root, { recursive: true, force: true });
});

function violationsFrom(source: string): Violation[] {
	return result.summary.violations.filter((violation) => violation.from === source);
}

describe("dependency-cruiser boundaries", () => {
	test("a module importing another module's src is reported as no-cross-module-import", () => {
		expect(violationsFrom("modules/beta/src/beta.module.ts").map(({ rule }) => rule.name)).toContain(
			"no-cross-module-import",
		);
	});

	test("domain/ importing infrastructure/ is reported as domain-is-pure", () => {
		expect(violationsFrom("modules/alpha/src/domain/thing.ts").map(({ rule }) => rule.name)).toEqual([
			"domain-is-pure",
		]);
	});

	test("domain/ may import the contract rule ids, not the rest of the contract", () => {
		expect(violationsFrom("modules/alpha/src/domain/rules.ts")).toEqual([]);
		expect(violationsFrom("modules/alpha/src/domain/schemas.ts").map(({ rule }) => rule.name)).toEqual([
			"domain-is-pure",
		]);
	});

	test("a service importing a command is reported as commands-are-the-top-layer", () => {
		expect(violationsFrom("modules/alpha/src/services/service.ts").map(({ rule }) => rule.name)).toEqual([
			"commands-are-the-top-layer",
		]);
	});

	test("a root adapter or the module file may compose a command", () => {
		expect(violationsFrom("modules/alpha/src/adapter.ts")).toEqual([]);
		expect(violationsFrom("modules/alpha/src/alpha.module.ts")).toEqual([]);
	});

	test("an import of @modules/x/<exports entry> from apps/cli is accepted", () => {
		const main = result.modules.find((module) => module.source === "apps/cli/src/main.ts");

		expect(main?.dependencies.map(({ resolved, couldNotResolve }) => ({ resolved, couldNotResolve }))).toEqual([
			{ resolved: "modules/alpha/src/alpha.module.ts", couldNotResolve: false },
			{ resolved: "modules/alpha/src/domain/thing.ts", couldNotResolve: false },
		]);
		expect(violationsFrom("apps/cli/src/main.ts")).toEqual([]);
	});

	test("a value import cycle is reported as no-circular, a type-only cycle is not", () => {
		expect(violationsFrom("modules/beta/src/cycle-a.ts").map(({ rule }) => rule.name)).toEqual(["no-circular"]);
		expect(violationsFrom("modules/beta/src/type-cycle-a.ts")).toEqual([]);
	});

	test("an app reaching a module file outside its exports is reported as apps-reach-module-exports-only", () => {
		expect(violationsFrom("apps/cli/src/deep.ts").map(({ rule }) => rule.name)).toEqual([
			"apps-reach-module-exports-only",
		]);
	});

	test("the CLI importing the MCP server or its SDK is reported, the server may import the SDK but no module", () => {
		expect(
			violationsFrom("apps/cli/src/embedded-server.ts")
				.map(({ rule }) => rule.name)
				.sort(),
		).toEqual(["mcp-sdk-stays-in-apps-mcp", "no-app-to-app"]);
		expect(violationsFrom("apps/mcp/src/server.ts").map(({ rule }) => rule.name)).toEqual([
			"mcp-server-drives-the-cli-only",
		]);
	});
});

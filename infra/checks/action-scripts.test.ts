import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPTS = join(import.meta.dir, "..", "..", "scripts", "action");
const MARKER = "<!-- khazad-report -->";

let work: string;

beforeEach(() => {
	work = mkdtempSync(join(tmpdir(), "khazad-action-"));
});

afterEach(() => {
	rmSync(work, { recursive: true, force: true });
});

function executable(name: string, body: string): string {
	const path = join(work, name);
	writeFileSync(path, `#!/bin/sh\n${body}\n`);
	chmodSync(path, 0o755);
	return path;
}

function fakeKhazad(): string {
	return executable(
		"khazad",
		`echo "$@" >> "${work}/calls.log"
case "$1" in
	report) printf '${MARKER}\\n## khazad: report of %s\\n' "$2"; exit 0 ;;
	audit) exit "\${FAKE_AUDIT_EXIT:-0}" ;;
esac
case " $* " in *" --sarif "*) echo '{"version":"2.1.0"}' ;; *) echo '{"ok":true}' ;; esac
exit "\${FAKE_EXIT:-0}"`,
	);
}

function run(script: string, args: string[], env: Record<string, string>) {
	const result = Bun.spawnSync(["sh", join(SCRIPTS, script), ...args], {
		env: { PATH: process.env.PATH ?? "", HOME: work, ...env },
		cwd: work,
	});
	return { code: result.exitCode, out: result.stdout.toString(), err: result.stderr.toString() };
}

function calls(): string[] {
	return readFileSync(join(work, "calls.log"), "utf8").trim().split("\n");
}

describe("run.sh", () => {
	function runEnv(extra: Record<string, string> = {}): Record<string, string> {
		return {
			KHAZAD: fakeKhazad(),
			SNIPPETS: "a.ts\nb.ts\n",
			REPO: "app",
			FAIL_ON: "new",
			AUDIT: "false",
			SARIF: "true",
			OUT_DIR: join(work, "out"),
			GITHUB_OUTPUT: join(work, "github-output"),
			...extra,
		};
	}

	test("passes fail-on and the snippet to investigate, then renders the PR comment", () => {
		const result = run("run.sh", [], runEnv());

		expect(result.code).toBe(0);
		expect(calls()[0]).toBe("investigate --drizzle a.ts --repo app --run --json --fail-on new");
		expect(calls()).toContain(`report ${join(work, "out", "run-1.json")} --format pr-comment`);
	});

	test("exit code 1 of a finding is kept in the output and does not stop the other steps", () => {
		const result = run("run.sh", [], runEnv({ FAKE_EXIT: "1" }));

		expect(result.code).toBe(0);
		expect(readFileSync(join(work, "github-output"), "utf8")).toContain("exit-code=1");
		expect(readdirSync(join(work, "out", "sarif")).sort()).toEqual(["run-1.sarif", "run-2.sarif"]);
	});

	test("the worst exit code wins: a database error beats a finding", () => {
		const result = run("run.sh", [], runEnv({ SNIPPETS: "a.ts", AUDIT: "true", FAKE_EXIT: "1", FAKE_AUDIT_EXIT: "4" }));

		expect(result.code).toBe(0);
		expect(readFileSync(join(work, "github-output"), "utf8")).toContain("exit-code=4");
	});

	test("one comment: the marker once, one section per snippet", () => {
		run("run.sh", [], runEnv());

		const comment = readFileSync(join(work, "out", "comment.md"), "utf8");

		expect(comment.split(MARKER).length - 1).toBe(1);
		expect(comment).toContain("run-1.json");
		expect(comment).toContain("run-2.json");
	});

	test("no sarif file when sarif is off, and no comment when the run failed beyond a finding", () => {
		run("run.sh", [], runEnv({ SARIF: "false", SNIPPETS: "a.ts", FAKE_EXIT: "4" }));

		expect(readdirSync(join(work, "out"))).not.toContain("sarif");
		expect(readdirSync(join(work, "out"))).not.toContain("comment.md");
	});

	test("the audit runs with the same fail-on and the config flag", () => {
		run("run.sh", [], runEnv({ SNIPPETS: "", AUDIT: "true", CONFIG: "khazad.config.ts" }));

		expect(calls()).toEqual(["audit --repo app --fail-on new --config khazad.config.ts"]);
	});
});

describe("install.sh", () => {
	test("installs the pinned version and prints the command", () => {
		const npm = executable(
			"npm",
			`echo "$@" >> "${work}/npm.log"; mkdir -p "$3/node_modules/.bin"; touch "$3/node_modules/.bin/khazad"`,
		);
		const result = run("install.sh", [], {
			PATH: `${work}:${process.env.PATH}`,
			VERSION: "0.1.0",
			INSTALL_DIR: join(work, "cli"),
			GITHUB_OUTPUT: join(work, "github-output"),
			NPM: npm,
		});

		expect(result.code).toBe(0);
		expect(readFileSync(join(work, "npm.log"), "utf8")).toContain("khazad@0.1.0");
		expect(readFileSync(join(work, "github-output"), "utf8")).toContain(
			`cli=${join(work, "cli", "node_modules", ".bin", "khazad")}`,
		);
	});

	test("an unpublished version fails with the way out", () => {
		const npm = executable("npm", "echo 'E404 not found' >&2; exit 1");
		const result = run("install.sh", [], {
			VERSION: "9.9.9",
			INSTALL_DIR: join(work, "cli"),
			GITHUB_OUTPUT: join(work, "github-output"),
			NPM: npm,
		});

		expect(result.code).toBe(2);
		expect(result.err).toContain("khazad@9.9.9 could not be installed from npm");
		expect(result.err).toContain("cli-command");
	});

	test("cli-command skips npm", () => {
		const result = run("install.sh", [], {
			CLI_COMMAND: "bun /x/main.ts",
			VERSION: "0.1.0",
			INSTALL_DIR: join(work, "cli"),
			GITHUB_OUTPUT: join(work, "github-output"),
			NPM: join(work, "missing-npm"),
		});

		expect(result.code).toBe(0);
		expect(readFileSync(join(work, "github-output"), "utf8")).toContain("cli=bun /x/main.ts");
	});
});

describe("comment.sh", () => {
	function gh(existingId: string): string {
		return executable(
			"gh",
			`echo "$@" >> "${work}/gh.log"
case "$*" in
	*"--paginate"*) printf '%s' '${existingId}' ;;
esac
exit "\${FAKE_GH_EXIT:-0}"`,
		);
	}

	function commentEnv(existingId: string, extra: Record<string, string> = {}): Record<string, string> {
		writeFileSync(join(work, "comment.md"), `${MARKER}\nbody\n`);
		return {
			GH: gh(existingId),
			REPO_SLUG: "o/r",
			PR_NUMBER: "7",
			COMMENT_FILE: join(work, "comment.md"),
			...extra,
		};
	}

	test("creates the comment when none carries the marker", () => {
		const result = run("comment.sh", [], commentEnv(""));

		expect(result.code).toBe(0);
		expect(readFileSync(join(work, "gh.log"), "utf8")).toContain("repos/o/r/issues/7/comments --method POST");
	});

	test("updates the comment that carries the marker", () => {
		const result = run("comment.sh", [], commentEnv("42"));

		expect(result.code).toBe(0);
		expect(readFileSync(join(work, "gh.log"), "utf8")).toContain("repos/o/r/issues/comments/42 --method PATCH");
	});

	test("a token that cannot write (fork PR) is a warning, not a failure", () => {
		const result = run("comment.sh", [], commentEnv("", { FAKE_GH_EXIT: "1" }));

		expect(result.code).toBe(0);
		expect(result.out).toContain("::warning::");
	});

	test("nothing to post calls nothing", () => {
		const result = run("comment.sh", [], { ...commentEnv(""), COMMENT_FILE: join(work, "absent.md") });

		expect(result.code).toBe(0);
		expect(readdirSync(work)).not.toContain("gh.log");
	});
});

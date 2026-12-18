import { describe, test } from "bun:test";
import type { Command } from "@packages/kit/command";
import type { Session } from "@packages/pg/connection";
import { FIXTURES } from "@packages/test/helpers";
import { COMMANDS } from "../cli.container.ts";
import { helpText, runCommand } from "../main.ts";
import {
	drizzleDdlCommand,
	drizzleEnvCommand,
	migrationsCommand,
	prismaEnvCommand,
	rulesCommand,
	securityCommand,
} from "./commands.ts";
import { expectGolden, machineMasked } from "./golden.ts";

const IN_FLIGHT = new Set(["autopilot"]);
const IN_FLIGHT_BLOCK = /^khazad autopilot [\s\S]*?\n\n(?=khazad )/m;

function unchanged(text: string): string {
	return text;
}

async function printed(command: Command<Session>, args: string[]): Promise<string> {
	return runCommand(command, args, FIXTURES);
}

async function expectBoth(name: string, command: Command<Session>, args: string[]): Promise<void> {
	expectGolden(`${name}.json`, await printed(command, [...args, "--json"]), machineMasked);
	expectGolden(`${name}.txt`, await printed(command, args), machineMasked);
}

describe("help goldens: khazad --help and every command's --help, byte for byte", () => {
	test("khazad --help, autopilot left out while it changes", () => {
		expectGolden("help.txt", helpText().replace(IN_FLIGHT_BLOCK, "khazad autopilot ...\n\n"), unchanged);
	});

	test.each(COMMANDS.filter(({ name }) => !IN_FLIGHT.has(name)).map(({ name }) => name))(
		"khazad %s --help",
		async (name) => {
			const command = COMMANDS.find((candidate) => candidate.name === name);

			if (command) expectGolden(`help-${name}.txt`, await printed(command, ["--help"]), unchanged);
		},
	);
});

describe("goldens of the commands that need no database: --json and plain text", () => {
	test("migrations lint", async () => {
		await expectBoth("migrations-lint", migrationsCommand, ["lint", "eval/drizzle-app/drizzle"]);
	});

	test("drizzle-env", async () => {
		await expectBoth("drizzle-env", drizzleEnvCommand, ["--repo", "drizzle-app"]);
	});

	test("drizzle-ddl", async () => {
		await expectBoth("drizzle-ddl", drizzleDdlCommand, ["snippets/ddl-partial-index.ts", "--repo", "drizzle-app"]);
	});

	test("prisma-env", async () => {
		await expectBoth("prisma-env", prismaEnvCommand, ["--repo", "prisma-app"]);
	});

	test("security --offline", async () => {
		await expectBoth("security-offline", securityCommand, ["--repo", "eval/drizzle-app", "--offline"]);
	});

	test("rules", async () => {
		await expectBoth("rules", rulesCommand, []);
		await expectBoth("rules-one", rulesCommand, ["sort_spills_to_disk"]);
	});
});

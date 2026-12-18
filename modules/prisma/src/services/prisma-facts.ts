import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { CommandResult } from "@packages/contract/outputs";
import { describeError } from "@packages/kit/errors";
import { migrationFolders } from "@packages/kit/migrations-dir";
import {
	clientGenerator,
	clientModule,
	type InstalledPackage,
	type LocatedSchema,
	locateSchema,
	requirePrismaClient,
	resolvePrismaPackage,
	supportsAdapters,
} from "./prisma-runtime.ts";

export type PrismaEnv = CommandResult<"prisma-env">;

export function readPrismaEnv(packageDir: string, schemaOverride?: string): PrismaEnv {
	const client = requirePrismaClient(packageDir);
	const schema = locateSchema(packageDir, schemaOverride);
	const adapter = resolvePrismaPackage("@prisma/adapter-pg", packageDir);
	const pg = resolvePrismaPackage("pg", packageDir);

	return {
		client,
		cli: resolvePrismaPackage("prisma", packageDir),
		adapter,
		pg,
		provider: schema.parsed.provider ?? null,
		schema: {
			path: schema.path,
			config: schema.config ?? null,
			files: schema.files.length,
			models: schema.parsed.models.length,
		},
		generator: generatorFacts(schema, packageDir),
		migrations: readMigrations(schema),
		run: runSupport(client.version, adapter, pg),
	};
}

function generatorFacts(schema: LocatedSchema, packageDir: string): PrismaEnv["generator"] {
	try {
		const generator = clientGenerator(schema);
		const output = generator.output ? resolve(dirname(generator.file), generator.output) : null;

		return { provider: generator.provider, output, client: clientPath(generator, packageDir) };
	} catch (error) {
		return { provider: "none", output: null, client: describeError(error) };
	}
}

function clientPath(generator: Parameters<typeof clientModule>[0], packageDir: string): string {
	try {
		return clientModule(generator, packageDir);
	} catch (error) {
		return describeError(error);
	}
}

function readMigrations(schema: LocatedSchema): PrismaEnv["migrations"] {
	const configured = schema.config
		? /migrations\s*:\s*\{[^}]*\bpath\s*:\s*["'`]([^"'`]+)["'`]/.exec(readFileSync(schema.config, "utf8"))?.[1]
		: undefined;
	const schemaDir = statSync(schema.path).isDirectory() ? schema.path : dirname(schema.path);
	const dir = configured && schema.config ? resolve(dirname(schema.config), configured) : join(schemaDir, "migrations");
	const names = migrationFolders(dir);
	const latest = names.at(-1);

	return latest ? { dir, count: names.length, latest } : { dir, count: names.length };
}

function runSupport(
	version: string,
	adapter: InstalledPackage | undefined,
	pg: InstalledPackage | undefined,
): PrismaEnv["run"] {
	if (!supportsAdapters(version))
		return { supported: false, reason: `Prisma ${version} predates generally available driver adapters (6.16)` };

	if (!adapter || !pg)
		return {
			supported: false,
			reason: "@prisma/adapter-pg and pg must be installed: --run binds them to its connection",
		};

	return { supported: true, reason: "the repo's @prisma/adapter-pg on one connection khazad holds, rolled back" };
}

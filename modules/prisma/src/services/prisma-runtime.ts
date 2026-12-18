import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { KhazadError, UsageError } from "@packages/kit/errors";
import { importObject, packageRoot, tryResolve } from "@packages/kit/repo-modules";
import { isObject, type JsonObject } from "@packages/kit/values";
import {
	type PrismaGenerator,
	type PrismaSchema,
	parsePrismaSchema,
	type SchemaFile,
} from "../domain/prisma-schema.ts";

const CONFIG_NAMES = ["prisma.config.ts", "prisma7.config.ts", "prisma.config.js", "prisma.config.mjs"];
const DEFAULT_SCHEMAS = ["prisma/schema.prisma", "schema.prisma", "prisma/schema"];
const CLIENT_FILES = ["client.ts", "client.mts", "client.js", "client.mjs"];
const ADAPTER_ERA = { major: 6, minor: 16 };

export interface InstalledPackage {
	version: string;
	path: string;
}

export interface LocatedSchema {
	path: string;
	config: string | undefined;
	files: SchemaFile[];
	parsed: PrismaSchema;
}

export interface RepoPrisma {
	packageDir: string;
	client: InstalledPackage;
	generator: PrismaGenerator;
	clientModule: string;
}

export interface LoadedClient {
	PrismaClient: new (options: JsonObject) => unknown;
	namespace: unknown;
	libraryDir: string;
}

export function locateSchema(packageDir: string, override?: string): LocatedSchema {
	const config = CONFIG_NAMES.map((name) => join(packageDir, name)).find((path) => existsSync(path));
	const path = override ?? schemaPath(packageDir, config);

	if (!path || !existsSync(path))
		throw new UsageError(
			`no Prisma schema found in ${packageDir} (prisma.config.ts schema, package.json prisma.schema, prisma/schema.prisma): point --repo at the package that holds it.`,
		);

	const files = schemaFiles(path);

	return { path, config, files, parsed: parsePrismaSchema(files, process.env) };
}

function schemaPath(packageDir: string, config: string | undefined): string | undefined {
	const fromConfig = config ? /\bschema\s*:\s*["'`]([^"'`]+)["'`]/.exec(readFileSync(config, "utf8"))?.[1] : undefined;

	if (fromConfig && config) return resolve(dirname(config), fromConfig);

	const fromManifest = manifestSchema(packageDir);

	if (fromManifest) return resolve(packageDir, fromManifest);

	return DEFAULT_SCHEMAS.map((name) => join(packageDir, name)).find((candidate) => existsSync(candidate));
}

function manifestSchema(packageDir: string): string | undefined {
	const manifestPath = join(packageDir, "package.json");
	const manifest: unknown = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, "utf8")) : undefined;
	const prisma = isObject(manifest) ? manifest.prisma : undefined;

	return isObject(prisma) && typeof prisma.schema === "string" ? prisma.schema : undefined;
}

function schemaFiles(path: string): SchemaFile[] {
	if (!statSync(path).isDirectory()) return [{ path, text: readFileSync(path, "utf8") }];

	return readdirSync(path, { recursive: true, encoding: "utf8" })
		.filter((name) => name.endsWith(".prisma"))
		.sort()
		.map((name) => join(path, name))
		.map((file) => ({ path: file, text: readFileSync(file, "utf8") }));
}

export function resolvePrismaPackage(name: string, packageDir: string): InstalledPackage | undefined {
	const entry = tryResolve(`${name}/package.json`, packageDir) ?? tryResolve(name, packageDir);
	const root = entry ? packageRoot(entry, name) : undefined;

	return root ? { version: root.version, path: root.dir } : undefined;
}

export function requirePrismaClient(packageDir: string): InstalledPackage {
	const client = resolvePrismaPackage("@prisma/client", packageDir);

	if (!client)
		throw new KhazadError(
			`cannot resolve @prisma/client from ${packageDir}: run the repo's install, or point --repo at the package using Prisma.`,
		);

	return client;
}

export function loadRepoPrisma(packageDir: string, schemaOverride?: string): RepoPrisma {
	const client = requirePrismaClient(packageDir);

	assertAdapterEra(client.version);

	const generator = clientGenerator(locateSchema(packageDir, schemaOverride));

	return { packageDir, client, generator, clientModule: clientModule(generator, packageDir) };
}

export function supportsAdapters(version: string): boolean {
	const [major = 0, minor = 0] = version.split(".").map(Number);

	return major > ADAPTER_ERA.major || (major === ADAPTER_ERA.major && minor >= ADAPTER_ERA.minor);
}

function assertAdapterEra(version: string): void {
	if (supportsAdapters(version)) return;

	throw new UsageError(
		`Prisma ${version} predates generally available driver adapters (6.16): khazad cannot bind its client to a rolled-back connection. Upgrade Prisma.`,
	);
}

export function clientGenerator(schema: LocatedSchema): PrismaGenerator {
	const generator = schema.parsed.generators.find(
		(candidate) => candidate.provider === "prisma-client" || candidate.provider === "prisma-client-js",
	);

	if (!generator) throw new UsageError(`${schema.path} has no prisma-client or prisma-client-js generator.`);

	return generator;
}

export function clientModule(generator: PrismaGenerator, packageDir: string): string {
	const output = generator.output ? resolve(dirname(generator.file), generator.output) : undefined;

	if (generator.provider === "prisma-client-js")
		return output ? join(output, "index.js") : (tryResolve("@prisma/client", packageDir) ?? "@prisma/client");

	const file = output ? CLIENT_FILES.map((name) => join(output, name)).find((path) => existsSync(path)) : undefined;

	if (!file)
		throw new UsageError(
			`no generated Prisma client under ${output ?? "the generator output"}: run prisma generate in ${packageDir}.`,
		);

	return file;
}

export async function loadClient(repo: RepoPrisma): Promise<LoadedClient> {
	if (!existsSync(repo.clientModule))
		throw new UsageError(
			`no generated Prisma client at ${repo.clientModule}: run prisma generate in ${repo.packageDir}.`,
		);

	const loaded = await importObject(repo.clientModule);
	const PrismaClient = loaded.PrismaClient;

	if (!isConstructor(PrismaClient)) throw new KhazadError(`${repo.clientModule} exports no PrismaClient.`);

	return { PrismaClient, namespace: loaded.Prisma, libraryDir: dirname(repo.clientModule) };
}

function isConstructor(value: unknown): value is new (options: JsonObject) => unknown {
	return typeof value === "function";
}

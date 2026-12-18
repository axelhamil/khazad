import { resolve } from "node:path";
import { callSiteTracker } from "@packages/kit/call-sites";
import { type CommandContext, flagOption } from "@packages/kit/command";
import { describeError, UsageError } from "@packages/kit/errors";
import type { CapturedQuery } from "@packages/kit/query-groups";
import { importUserFile } from "@packages/kit/repo-modules";
import { isObject, type JsonObject } from "@packages/kit/values";
import type { Session } from "@packages/pg/connection";
import { guardedRunUrl, openRawConnection, runRolledBack } from "@packages/pg/repo-driver";
import type { QueryMeasurer } from "../application/ports/query-measurer.port.ts";
import {
	khazadAdapterFactory,
	loadRepoAdapter,
	type Queryable,
	recordingQueryable,
	repoQueryable,
} from "./prisma-adapter.ts";
import { type LoadedClient, loadClient, loadRepoPrisma, type RepoPrisma } from "./prisma-runtime.ts";

export interface PrismaCaptured {
	mode: "record" | "run";
	queries: CapturedQuery[];
}

type Snippet = (input: JsonObject) => unknown;

export interface SnippetInput {
	context: CommandContext<Session>;
	snippet: string;
	repo: string;
	schema?: string;
}

export async function capturePrisma(
	measurer: QueryMeasurer,
	input: SnippetInput,
): Promise<{ repo: RepoPrisma; captured: PrismaCaptured }> {
	const { context } = input;
	const schema = input.schema ? resolve(context.cwd, input.schema) : undefined;
	const repo = loadRepoPrisma(resolve(context.cwd, input.repo), schema);
	const snippet = await loadSnippet(input.snippet, context.cwd);
	const client = await loadClient(repo);
	const captured = flagOption(context.values, "run")
		? await runMode(measurer, context, { repo, client, snippet })
		: await recordMode(context, client, snippet);

	return { repo, captured };
}

async function loadSnippet(path: string, cwd: string): Promise<Snippet> {
	const loaded = await importUserFile(path, cwd);
	const main = loaded.default;

	if (typeof main !== "function")
		throw new UsageError(`${path} must export default a function ({ prisma, Prisma }) => ...`);

	return (input) => main(input);
}

async function recordMode(
	context: CommandContext<Session>,
	client: LoadedClient,
	snippet: Snippet,
): Promise<PrismaCaptured> {
	const queries: CapturedQuery[] = [];

	try {
		await runSnippet(context, client, snippet, { inner: recordingQueryable, queries });
	} catch (error) {
		if (queries.length === 0) throw error;
	}

	return { mode: "record", queries };
}

async function runMode(
	measurer: QueryMeasurer,
	context: CommandContext<Session>,
	input: { repo: RepoPrisma; client: LoadedClient; snippet: Snippet },
): Promise<PrismaCaptured> {
	const repoAdapter = await loadRepoAdapter(input.repo.packageDir);
	const url = await guardedRunUrl(context);
	const connection = await openRawConnection("node-postgres", input.repo.packageDir, url, "Prisma");
	const run = { setups: measurer.setups(context), setupSeed: measurer.setupSeed };

	return runRolledBack(connection, context, run, async (): Promise<PrismaCaptured> => {
		const inner = await repoQueryable(repoAdapter, connection.client);
		const queries: CapturedQuery[] = [];

		await runSnippet(context, input.client, input.snippet, { inner, queries });

		return { mode: "run", queries };
	});
}

async function runSnippet(
	context: CommandContext<Session>,
	client: LoadedClient,
	snippet: Snippet,
	capture: { inner: Queryable; queries: CapturedQuery[] },
): Promise<void> {
	const sites = callSiteTracker(context.cwd, [client.libraryDir]);
	const adapter = khazadAdapterFactory(capture.inner, { sink: capture.queries, site: sites.current });
	const prisma = boundClient(client, adapter);

	await snippet({ prisma: isObject(prisma) ? sites.track(prisma) : prisma, Prisma: client.namespace });
}

function boundClient(client: LoadedClient, adapter: object): unknown {
	try {
		return new client.PrismaClient({ adapter });
	} catch (error) {
		throw new UsageError(
			`the repo's PrismaClient refused a driver adapter (${describeError(error)}): khazad cannot bind it to its rolled-back connection, so it runs nothing. Use a Prisma client with driver adapters (6.16+, or the driverAdapters preview).`,
		);
	}
}

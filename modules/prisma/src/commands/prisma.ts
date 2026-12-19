import type { CommandResult } from "@packages/contract/outputs";
import { type Command, type CommandContext, flagOption, stringOption } from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import type { Session } from "@packages/pg/connection";
import type { Ui } from "@packages/tui/ui";
import type { QueryMeasurer } from "../application/ports/query-measurer.port.ts";
import { capturePrisma, type PrismaCaptured } from "../services/prisma-capture.ts";
import type { RepoPrisma } from "../services/prisma-runtime.ts";

export function createPrismaCommand(measurer: QueryMeasurer): Command<Session> {
	return {
		name: "prisma",
		usage:
			"prisma <snippet.ts> --repo <package dir> [--schema schema.prisma] [--run] [--index DDL]... [--check-results] <explain options>",
		summary: "get the SQL the repo's Prisma client really sends (through a driver adapter), then explain or compare it",
		options: {
			...measurer.options,
			repo: { type: "string" },
			schema: { type: "string" },
			run: { type: "boolean" },
			index: { type: "string", multiple: true },
			"after-setup": { type: "string", multiple: true },
			"check-results": { type: "boolean" },
			"sql-only": { type: "boolean" },
		},
		help: [
			"  snippet: export default async ({ prisma, Prisma }) => ...; prisma is the repo's own generated PrismaClient",
			"           (from the generator output of its schema), import repo files by absolute path",
			"  --repo DIR      package with the Prisma schema and the generated client (Prisma 6.16+, driver adapters)",
			"  --schema FILE   the schema.prisma (or folder) when it is not found from prisma.config.ts or prisma/",
			"  record mode     (default) no database: a khazad adapter records each statement and answers it with no",
			"                  rows, so a query that needs a previous result stops the snippet (what ran is kept)",
			"  --run           the repo's @prisma/adapter-pg on one pg connection khazad holds, inside its transaction,",
			"                  all rolled back; $transaction becomes a savepoint, COMMIT never leaves; without the adapter",
			"                  (or a client refusing it) --run is refused; groups repeats (N+1), then explains each distinct",
			"                  statement with its first params, with its call site (file:line, relative to the working dir)",
			"  --index DDL     compare each statement with this candidate index instead of a plain explain",
			"  --check-results with --index: also compare the rows, not only the row count",
			"  --sql-only      print the emitted SQL and params, no measurement (record mode needs no database)",
		].join("\n"),
		run: async (context) => {
			const snippet = context.positionals[0];
			const repoDir = stringOption(context.values, "repo");

			if (!snippet || !repoDir) throw new UsageError("usage: khazad prisma <snippet.ts> --repo <package dir>");

			const { repo, captured } = await capturePrisma(measurer, {
				context,
				snippet,
				repo: repoDir,
				schema: stringOption(context.values, "schema"),
			});

			if (flagOption(context.values, "sql-only")) return listed(measurer, repo, captured, context.ui);

			return measured(measurer, context, repo, captured);
		},
	};
}

function listed(measurer: QueryMeasurer, repo: RepoPrisma, captured: PrismaCaptured, ui: Ui) {
	const list = measurer.listCaptured(captured.queries, ui);

	return {
		text: `${headerText(repo, captured)}\n${list.text}`,
		json: { prisma: prismaInfo(repo, captured), groups: list.groups } satisfies CommandResult<"prisma">,
	};
}

async function measured(
	measurer: QueryMeasurer,
	context: CommandContext<Session>,
	repo: RepoPrisma,
	captured: PrismaCaptured,
) {
	const result = await measurer.measureCaptured(context, {
		orm: "prisma",
		queries: captured.queries,
		listed: captured.mode === "run",
	});

	return {
		text: `${headerText(repo, captured)}\n${result.text}`,
		json: {
			prisma: prismaInfo(repo, captured),
			captured: result.captured,
			groups: result.groups,
			measurements: result.measurements,
		} satisfies CommandResult<"prisma">,
		findings: result.findings,
	};
}

function headerText(repo: RepoPrisma, captured: PrismaCaptured): string {
	return `Prisma ${repo.client.version} (${repo.generator.provider}), ${captured.mode} mode`;
}

function prismaInfo(repo: RepoPrisma, captured: PrismaCaptured) {
	return { version: repo.client.version, generator: repo.generator.provider, mode: captured.mode };
}

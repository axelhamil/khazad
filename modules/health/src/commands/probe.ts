import { outputSchemas } from "@packages/contract/outputs";
import { type Command, stringOption } from "@packages/kit/command";
import { age, bytes, int, pct } from "@packages/kit/format";
import { type JsonObject, num, optNum, optStr, str } from "@packages/kit/values";
import { EXPLAIN_OPTIONS } from "@packages/pg/capabilities";
import { readExtensions, readSettings } from "@packages/pg/catalog";
import type { Session } from "@packages/pg/connection";
import { findPostgresImages, type ImageRef, resolveRepo } from "@packages/pg/repo-images";
import type { Ui } from "@packages/tui/ui";
import { readTopTables, TOP_TABLES } from "../infrastructure/top-tables.ts";

export const probeCommand: Command<Session> = {
	name: "probe",
	usage: "probe [--repo <dir>]",
	summary: "server version, EXPLAIN capabilities, key settings, extensions, repo image, top tables",
	options: { repo: { type: "string" } },
	help: "  --repo <dir>  where to look for compose files and Dockerfiles (default: git root of cwd)",
	run: async (context) => {
		const capabilities = (await context.connect()).capabilities;
		const repo = resolveRepo(stringOption(context.values, "repo"), context.cwd);
		const images = repo ? findPostgresImages(repo) : [];
		const data = await (await context.connect()).transaction("read", async (tx) => ({
			settings: await readSettings(tx),
			extensions: await readExtensions(tx),
			tables: await readTopTables(tx),
		}));
		const mismatches = images.filter((image) => image.major !== undefined && image.major !== capabilities.major);
		const json = { server: capabilities, repo, images, mismatches, ...data };

		return { text: probeText(json, context.ui), json: outputSchemas.probe.parse(json) };
	},
};

interface ProbeJson {
	server: {
		version: string;
		versionNum: number;
		major: number;
		explainOptions: string[];
		expectedButRefused: string[];
		buffersImplied: boolean;
		plannerFeatures: { since: number; feature: string; consequence: string }[];
	};
	repo: string | undefined;
	images: ImageRef[];
	mismatches: ImageRef[];
	settings: JsonObject[];
	extensions: JsonObject[];
	tables: JsonObject[];
}

function probeText(probe: ProbeJson, ui: Ui): string {
	const server = probe.server;
	const refused =
		server.expectedButRefused.length > 0
			? ` (expected by version but refused: ${server.expectedButRefused.join(", ")})`
			: "";
	const absent = EXPLAIN_OPTIONS.filter((option) => !server.explainOptions.includes(option.name))
		.map((option) => `${option.name} (${option.since}+)`)
		.join(", ");

	return [
		`PostgreSQL ${server.version} (server_version_num ${server.versionNum})`,
		`EXPLAIN options: ${server.explainOptions.join(", ") || "none beyond ANALYZE, BUFFERS, SETTINGS"}${refused}`,
		`absent: ${absent || "none"}${server.buffersImplied ? "; BUFFERS implied by ANALYZE" : ""}`,
		ui.section(
			"Planner features available",
			server.plannerFeatures
				.map((feature) => `- ${feature.feature} (${feature.since}+): ${feature.consequence}`)
				.join("\n"),
		),
		ui.section("Repo images", imagesText(probe)),
		ui.section(
			"Settings",
			ui.table(
				["setting", "value", "source"],
				probe.settings.map((row) => [str(row, "name"), str(row, "value"), str(row, "source")]),
			),
		),
		ui.section("Extensions", extensionsText(probe.extensions, ui)),
		ui.section(`Top ${TOP_TABLES} tables by size`, tablesText(probe.tables, ui)),
	].join("\n");
}

function imagesText(probe: ProbeJson): string {
	if (!probe.repo) return "no repo found (not in a git repository, pass --repo)";

	if (probe.images.length === 0) return `no postgres image found in compose files or Dockerfiles under ${probe.repo}`;

	const lines = probe.images.map((image) => {
		const flag =
			image.major !== undefined && image.major !== probe.server.major
				? `  MISMATCH: server is ${probe.server.major}`
				: "";

		return `${image.file}: ${image.image}:${image.tag}${flag}`;
	});

	return lines.join("\n");
}

function extensionsText(extensions: JsonObject[], ui: Ui): string {
	return ui.table(
		["extension", "available", "installed"],
		extensions.map((row) => [str(row, "name"), optStr(row, "available") ?? "no", optStr(row, "installed") ?? "no"]),
	);
}

function tablesText(tables: JsonObject[], ui: Ui): string {
	if (tables.length === 0) return "no user tables";

	return ui.table(
		["table", "size", "reltuples", "pages", "dead", "analyzed", "vacuumed", "hot upd", "seq_scan", "idx_scan"],
		tables.map((row) => [
			str(row, "table_name"),
			bytes(num(row, "total_bytes")),
			int(num(row, "reltuples")),
			int(num(row, "pages")),
			pct(optNum(row, "dead_ratio")),
			agoText(optNum(row, "analyze_age")),
			agoText(optNum(row, "vacuum_age")),
			pct(optNum(row, "hot_ratio")),
			int(num(row, "seq_scan")),
			int(num(row, "idx_scan")),
		]),
	);
}

function agoText(seconds: number | undefined): string {
	return seconds === undefined ? "never" : `${age(seconds)} ago`;
}

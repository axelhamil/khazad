import { UsageError } from "@packages/kit/errors";

export interface SchemaFile {
	path: string;
	text: string;
}

interface PrismaField {
	name: string;
	column: string;
}

export interface PrismaModel {
	name: string;
	table: string;
	schema: string;
	fields: PrismaField[];
	file: string;
	closeOffset: number;
}

export interface PrismaGenerator {
	name: string;
	provider: string;
	output: string | undefined;
	file: string;
}

export interface PrismaSchema {
	models: PrismaModel[];
	generators: PrismaGenerator[];
	provider: string | undefined;
}

export interface IndexColumn {
	name: string;
	order: "asc" | "desc";
}

interface Block {
	kind: string;
	name: string;
	body: string;
	file: string;
	closeOffset: number;
}

const BLOCK = /^[ \t]*(model|generator|datasource|enum|view|type)\s+(\w+)\s*\{/gm;
const QUOTED = (attribute: string) => new RegExp(`${attribute}\\(\\s*(?:name:\\s*)?"([^"]*)"`);
const MAP = QUOTED("@map");
const TABLE_MAP = QUOTED("@@map");
const SCHEMA = QUOTED("@@schema");

export type UrlEnvironment = Record<string, string | undefined>;

/**
 * Parses the models, generators and datasource provider of Prisma schema files. A model with no `@@schema`
 * sits in the `?schema=` of the datasource url, a literal or the `env("NAME")` read from `env`, else `public`.
 */
export function parsePrismaSchema(files: SchemaFile[], env: UrlEnvironment = {}): PrismaSchema {
	const blocks = files.flatMap(blocksOf);
	const modelNames = new Set(blocks.filter((block) => block.kind === "model").map((block) => block.name));
	const datasource = blocks.find((block) => block.kind === "datasource");
	const defaultSchema = datasource ? urlSchema(datasource.body, env) : "public";

	return {
		models: blocks.filter((block) => block.kind === "model").map((block) => modelOf(block, modelNames, defaultSchema)),
		generators: blocks.filter((block) => block.kind === "generator").map(generatorOf),
		provider: datasource ? setting(datasource.body, "provider") : undefined,
	};
}

export function findModel(schema: PrismaSchema, qualifiedTable: string): PrismaModel {
	const model = schema.models.find((candidate) => `${candidate.schema}.${candidate.table}` === qualifiedTable);

	if (!model)
		throw new UsageError(
			`no Prisma model maps to ${qualifiedTable} (models: ${schema.models.map(({ name }) => name).join(", ") || "none"}): is this the schema of this database?`,
		);

	return model;
}

export function indexAttribute(model: PrismaModel, columns: IndexColumn[], name: string): string {
	const fields = columns.map((column) => {
		const field = model.fields.find((candidate) => candidate.column === column.name);

		if (!field)
			throw new UsageError(`the Prisma model ${model.name} has no scalar field mapped to the column ${column.name}.`);

		return column.order === "desc" ? `${field.name}(sort: Desc)` : field.name;
	});

	return `@@index([${fields.join(", ")}], map: ${JSON.stringify(name)})`;
}

export function withIndexLine(text: string, model: PrismaModel, attribute: string): string {
	const before = text.slice(0, model.closeOffset).replace(/\s*$/, "");

	return `${before}\n  ${attribute}\n${text.slice(model.closeOffset)}`;
}

function blocksOf(file: SchemaFile): Block[] {
	const text = withoutComments(file.text);

	return [...text.matchAll(BLOCK)].map((match) => {
		const open = match.index + match[0].length;
		const close = text.indexOf("\n}", open) + 1 || text.length;

		return {
			kind: match[1] ?? "",
			name: match[2] ?? "",
			body: text.slice(open, close),
			file: file.path,
			closeOffset: close,
		};
	});
}

function withoutComments(text: string): string {
	return text.replace(/"(?:[^"\\\n]|\\.)*"|\/\/[^\n]*/g, (token) =>
		token.startsWith("//") ? " ".repeat(token.length) : token,
	);
}

function urlSchema(datasourceBody: string, env: UrlEnvironment): string {
	const named = /^\s*url\s*=\s*env\(\s*"([^"]*)"\s*\)/m.exec(datasourceBody)?.[1];
	const url = named ? env[named] : setting(datasourceBody, "url");
	const query = url?.split("?")[1] ?? "";

	return new URLSearchParams(query).get("schema") || "public";
}

function modelOf(block: Block, modelNames: Set<string>, defaultSchema: string): PrismaModel {
	const lines = block.body.split("\n").map((line) => line.trim());

	return {
		name: block.name,
		table: TABLE_MAP.exec(block.body)?.[1] ?? block.name,
		schema: SCHEMA.exec(block.body)?.[1] ?? defaultSchema,
		fields: lines.flatMap((line) => scalarField(line, modelNames)),
		file: block.file,
		closeOffset: block.closeOffset,
	};
}

function scalarField(line: string, modelNames: Set<string>): PrismaField[] {
	const match = /^(\w+)\s+(\w+)(\[\])?\??/.exec(line);

	if (!match?.[1] || !match[2] || match[3] || modelNames.has(match[2]) || line.includes("@relation")) return [];

	return [{ name: match[1], column: MAP.exec(line)?.[1] ?? match[1] }];
}

function generatorOf(block: Block): PrismaGenerator {
	return {
		name: block.name,
		provider: setting(block.body, "provider") ?? "",
		output: setting(block.body, "output"),
		file: block.file,
	};
}

function setting(body: string, key: string): string | undefined {
	return new RegExp(`^\\s*${key}\\s*=\\s*"([^"]*)"`, "m").exec(body)?.[1];
}

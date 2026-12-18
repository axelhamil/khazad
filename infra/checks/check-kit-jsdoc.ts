import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

/** One undocumented public export: where it is declared and under which name it is exported. */
export interface MissingJsDoc {
	file: string;
	line: number;
	symbol: string;
}

interface Workspace {
	dir: string;
	entries: string[];
}

const SCANNED_DIRS = ["packages", "modules"] as const;
const TS_ENTRY = /\.tsx?$/;
const NAME_WORD = /[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g;
const COMMENT_WORD = /[\p{L}\p{N}]+/gu;
const FILLER_WORDS: ReadonlySet<string> = new Set(["a", "an", "the", "todo", "fixme", "tbd", "wip", "xxx", "see"]);
const POSSESSIVE = /['’]s\b/giu;
const PLURAL_ENDINGS = ["", "s", "es"] as const;

function sameStem(word: string, nameWord: string): boolean {
	return PLURAL_ENDINGS.some((ending) => word === `${nameWord}${ending}` || nameWord === `${word}${ending}`);
}

/**
 * Whether a JSDoc text says more than the name it documents: once the words of the name
 * (plural and possessive included), the articles and the placeholders (`TODO`, `FIXME`) are
 * removed, at least one word must remain. "The system clock." on `systemClock` fails.
 */
export function saysMoreThanName(comment: string, name: string): boolean {
	const nameWords = [...(name.match(NAME_WORD) ?? []).map((word) => word.toLowerCase()), name.toLowerCase()];
	const words = (comment.replace(POSSESSIVE, "").match(COMMENT_WORD) ?? []).map((word) => word.toLowerCase());

	const isNameWord = (word: string): boolean => nameWords.some((nameWord) => sameStem(word, nameWord));

	return words.some((word) => !FILLER_WORDS.has(word) && !isNameWord(word));
}

function stringLeaves(value: unknown): string[] {
	if (typeof value === "string") return [value];

	if (value === null || typeof value !== "object") return [];

	return Object.values(value).flatMap(stringLeaves);
}

function readWorkspace(dir: string): Workspace {
	const manifest: unknown = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
	const exportsField = typeof manifest === "object" && manifest !== null ? Reflect.get(manifest, "exports") : undefined;
	const targets = stringLeaves(exportsField ?? {}).filter((target) => TS_ENTRY.test(target));

	return { dir, entries: [...new Set(targets.map((target) => join(dir, target)))] };
}

function readWorkspaces(root: string): Workspace[] {
	return SCANNED_DIRS.flatMap((scanned) => {
		const parent = join(root, scanned);

		if (!existsSync(parent)) return [];

		return readdirSync(parent)
			.sort()
			.map((name) => join(parent, name))
			.filter((dir) => existsSync(join(dir, "package.json")))
			.map(readWorkspace)
			.filter((workspace) => workspace.entries.length > 0);
	});
}

function openProgram(workspace: Workspace): ts.Program {
	const config = join(workspace.dir, "tsconfig.json");
	const parsed = ts.getParsedCommandLineOfConfigFile(
		config,
		{},
		{ ...ts.sys, onUnRecoverableConfigFileDiagnostic() {} },
	);

	if (!parsed) throw new Error(`${config} could not be read`);

	return ts.createProgram(workspace.entries, parsed.options);
}

function exportsOfEntry(program: ts.Program, entry: string): ts.Symbol[] {
	const sourceFile = program.getSourceFile(entry);

	if (!sourceFile) throw new Error(`${entry} is not in the program`);

	const moduleSymbol = program.getTypeChecker().getSymbolAtLocation(sourceFile);

	return moduleSymbol ? program.getTypeChecker().getExportsOfModule(moduleSymbol) : [];
}

function undocumentedOf(checker: ts.TypeChecker, exported: ts.Symbol, dir: string): MissingJsDoc | undefined {
	const symbol = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
	const declaration = symbol.declarations?.find((node) => node.getSourceFile().fileName.startsWith(`${dir}/`));

	if (!declaration) return undefined;

	const comment = ts.displayPartsToString(symbol.getDocumentationComment(checker));

	if (saysMoreThanName(comment, symbol.name)) return undefined;

	const sourceFile = declaration.getSourceFile();
	const line = sourceFile.getLineAndCharacterOfPosition(declaration.getStart()).line + 1;

	return { file: sourceFile.fileName, line, symbol: exported.name };
}

function undocumentedIn(workspace: Workspace): MissingJsDoc[] {
	const program = openProgram(workspace);
	const checker = program.getTypeChecker();

	return workspace.entries.flatMap((entry) =>
		exportsOfEntry(program, entry).flatMap((exported) => undocumentedOf(checker, exported, workspace.dir) ?? []),
	);
}

/**
 * Every export reachable from the `exports` of a workspace of `<root>/packages` or `<root>/modules`,
 * re-exports followed, whose declaration has no JSDoc saying more than its name. A symbol declared
 * outside the workspace is that workspace's to document and is skipped. Sorted by file and line.
 */
export function findUndocumented(root: string): MissingJsDoc[] {
	const found = new Map<string, MissingJsDoc>();

	for (const missing of readWorkspaces(root).flatMap(undocumentedIn)) {
		found.set(`${missing.file}:${missing.line}:${missing.symbol}`, missing);
	}

	return [...found.values()].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

if (import.meta.main) {
	const root = join(import.meta.dir, "..", "..");
	const missing = findUndocumented(root);

	for (const { file, line, symbol } of missing) {
		process.stderr.write(`${file.slice(root.length + 1)}:${line} ${symbol}\n`);
	}

	if (missing.length > 0) {
		process.stderr.write(`check:kit-jsdoc: ${missing.length} public exports without JSDoc\n`);
		process.exit(1);
	}

	process.stdout.write("check:kit-jsdoc: every public export of packages/* and modules/* documented\n");
}

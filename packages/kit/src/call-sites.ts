import { AsyncLocalStorage } from "node:async_hooks";
import { isAbsolute, relative } from "node:path";

/** A code line: file (relative to the working directory when inside it) and 1-based line. */
export interface CallSite {
	file: string;
	line: number;
}

/**
 * Tags an ORM client so the statements it sends know the user line that started them. `track` wraps the
 * client: a method call reads the first stack frame outside libraries and returns objects tagged with
 * that site; any method of a tagged object (`then`, `execute`) runs with it as the current site, kept
 * across awaits, which `current` reads where the ORM sends the statement.
 */
export interface CallSiteTracker {
	track(client: object): object;
	current(): CallSite | undefined;
}

type Callable = Parameters<typeof Reflect.apply>[0];

interface Tracking {
	store: AsyncLocalStorage<CallSite | undefined>;
	cwd: string;
	library: (file: string) => boolean;
}

const FRAME = /(?:\(|at )([^()]+):(\d+):\d+\)?$/;
const ABSOLUTE = /^(?:\/|[A-Za-z]:[\\/])/;
const LIBRARY = /[\\/](?:node_modules|drizzle-orm)[\\/]/;

/**
 * A tracker reporting sites relative to `cwd`. Frames in node_modules, drizzle-orm, this file or under
 * one of `libraryDirs` (absolute, such as a generated ORM client inside the repo) are never a call site.
 */
export function callSiteTracker(cwd: string, libraryDirs: string[] = []): CallSiteTracker {
	const tracking: Tracking = {
		store: new AsyncLocalStorage(),
		cwd,
		library: (file) => libraryDirs.some((dir) => !relative(dir, file).startsWith("..")),
	};

	return { track: (client) => tracked(client, undefined, tracking), current: () => tracking.store.getStore() };
}

function tracked(target: object, site: CallSite | undefined, tracking: Tracking): object {
	return new Proxy(target, {
		get: (object, property) => {
			const value: unknown = Reflect.get(object, property);

			if (typeof value === "function") return method(value, object, site, tracking);

			if (site === undefined && isTrackable(value)) return tracked(value, undefined, tracking);

			return value;
		},
	});
}

function method(fn: Callable, target: object, site: CallSite | undefined, tracking: Tracking) {
	return (...args: unknown[]) => {
		const callSite = site ?? callerSite(tracking);
		const result: unknown = tracking.store.run(callSite, () => Reflect.apply(fn, target, args));

		return isTrackable(result) ? tracked(result, callSite, tracking) : result;
	};
}

function isTrackable(value: unknown): value is object {
	return typeof value === "object" && value !== null && !(value instanceof Promise);
}

function callerSite(tracking: Tracking): CallSite | undefined {
	const frame = userFrame(new Error().stack ?? "", import.meta.path, tracking.library);

	if (!frame) return undefined;

	const path = relative(tracking.cwd, frame.file);
	const outside = path.startsWith("..") || isAbsolute(path);

	return { file: outside ? frame.file : path, line: frame.line };
}

function userFrame(stack: string, ownFile: string, library: (file: string) => boolean): CallSite | undefined {
	return stack
		.split("\n")
		.slice(1)
		.map(parseFrame)
		.find((frame) => frame !== undefined && isUserFile(frame.file, ownFile) && !library(frame.file));
}

function parseFrame(text: string): CallSite | undefined {
	const match = FRAME.exec(text.trim());
	const file = match?.[1]?.replace(/^file:\/\//, "");
	const line = Number(match?.[2]);

	if (!file || !Number.isInteger(line)) return undefined;

	return { file, line };
}

function isUserFile(file: string, ownFile: string): boolean {
	return ABSOLUTE.test(file) && !LIBRARY.test(file) && file !== ownFile;
}

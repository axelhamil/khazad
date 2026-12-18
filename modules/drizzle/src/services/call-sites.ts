import { isAbsolute, relative } from "node:path";
import { type CallSite, userFrame } from "../domain/call-site.ts";

export interface CallSiteTracker {
	track(db: object): object;
	current(): CallSite | undefined;
}

type Callable = Parameters<typeof Reflect.apply>[0];
type Scope = <T>(site: CallSite | undefined, work: () => T) => T;

export function callSiteTracker(cwd: string): CallSiteTracker {
	let current: CallSite | undefined;
	const within: Scope = (site, work) => {
		const previous = current;

		current = site;

		try {
			return work();
		} finally {
			current = previous;
		}
	};

	return { track: (db) => tracked(db, undefined, { within, cwd }), current: () => current };
}

interface Tracking {
	within: Scope;
	cwd: string;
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
		const callSite = site ?? callerSite(tracking.cwd);
		const result: unknown = tracking.within(callSite, () => Reflect.apply(fn, target, args));

		return isTrackable(result) ? tracked(result, callSite, tracking) : result;
	};
}

function isTrackable(value: unknown): value is object {
	return typeof value === "object" && value !== null && !(value instanceof Promise);
}

function callerSite(cwd: string): CallSite | undefined {
	const frame = userFrame(new Error().stack ?? "", import.meta.path);

	if (!frame) return undefined;

	const path = relative(cwd, frame.file);
	const outside = path.startsWith("..") || isAbsolute(path);

	return { file: outside ? frame.file : path, line: frame.line };
}

import {
	appendFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
	type AgentCall,
	AUTOPILOT_DIR,
	AUTOPILOT_FILES,
	parseAgentCall,
	parseRunManifest,
	type RunManifest,
	type StageFailure,
} from "@packages/contract/autopilot";
import { type Envelope, parseEnvelope } from "@packages/contract/envelope";
import { UsageError } from "@packages/kit/errors";

export interface RunDir {
	dir: string;
	manifest: RunManifest;
}

export function createRun(stateDir: string, pick: Pick<RunManifest, "top" | "readsOnly">, now: Date): RunDir {
	const startedAt = now.toISOString();
	const manifest: RunManifest = { id: startedAt.replace(/[:.]/g, "-"), startedAt, ...pick };
	const dir = join(stateDir, AUTOPILOT_DIR, manifest.id);

	writeJson(join(dir, AUTOPILOT_FILES.manifest), manifest);

	return { dir, manifest };
}

export function latestRun(stateDir: string): RunDir {
	const root = join(stateDir, AUTOPILOT_DIR);
	const id = existsSync(root) ? readdirSync(root).sort().at(-1) : undefined;

	if (!id) throw new UsageError(`no autopilot run in ${root} to resume: run khazad autopilot without --resume first.`);

	const dir = join(root, id);
	const path = join(dir, AUTOPILOT_FILES.manifest);
	const parsed = existsSync(path) ? parseRunManifest(readFileSync(path, "utf8")) : undefined;

	if (!parsed?.ok) throw new UsageError(`${path} is missing or unreadable: start a new run without --resume.`);

	return { dir, manifest: parsed.value };
}

export function queryDir(run: RunDir, statement: string): string {
	return join(run.dir, "queries", statement.replace(":", "-"));
}

export function readEnvelopeFile(path: string): Envelope | undefined {
	if (!existsSync(path)) return undefined;

	try {
		return parseEnvelope(JSON.parse(readFileSync(path, "utf8")));
	} catch {
		return undefined;
	}
}

export function writeFailure(dir: string, failure: StageFailure): void {
	writeJson(join(dir, AUTOPILOT_FILES.failure), failure);
}

export function clearFailure(dir: string): void {
	rmSync(join(dir, AUTOPILOT_FILES.failure), { force: true });
}

export function appendAgentCall(run: RunDir, call: AgentCall): void {
	appendFileSync(join(run.dir, AUTOPILOT_FILES.agentCalls), `${JSON.stringify(call)}\n`);
}

export function readAgentCalls(run: RunDir): AgentCall[] {
	const path = join(run.dir, AUTOPILOT_FILES.agentCalls);

	if (!existsSync(path)) return [];

	return readFileSync(path, "utf8")
		.split("\n")
		.flatMap((line) => {
			const parsed = line === "" ? undefined : parseAgentCall(line);

			return parsed?.ok ? [parsed.value] : [];
		});
}

export function writeJson(path: string, value: unknown): void {
	writeText(path, `${JSON.stringify(value, null, "\t")}\n`);
}

export function writeText(path: string, text: string): void {
	mkdirSync(dirname(path), { recursive: true });

	const temp = `${path}.${process.pid}.tmp`;

	writeFileSync(temp, text);
	renameSync(temp, path);
}

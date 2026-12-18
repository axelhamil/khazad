import { readFileSync, statSync } from "node:fs";
import { dirname } from "node:path";

const path = Bun.argv.find((arg) => arg.startsWith("--after-file="))?.slice("--after-file=".length);

if (Bun.argv.includes("--hang")) await Bun.sleep(60_000);

console.log(
	JSON.stringify({
		args: Bun.argv.slice(2),
		cwd: process.cwd(),
		stdin: await Bun.stdin.text(),
		file: path && { path, text: readFileSync(path, "utf8"), dirMode: statSync(dirname(path)).mode & 0o777 },
	}),
);

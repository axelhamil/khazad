import { expect, test } from "bun:test";
import { stripAnsi, visibleWidth } from "@packages/tui/ansi";
import { richUi } from "@packages/tui/ui";
import { reportText } from "../commands/security.ts";
import type { SecurityReport } from "../services/security-scan.ts";

const REPORT: SecurityReport = {
	repo: "/srv/projects/a-fairly-long-repository-name/packages/application",
	drizzleOrm: { version: "0.45.2", path: "/x" },
	typescript: { version: "5.9.3", path: "/y" },
	files: 120,
	findings: [],
	migrations: { dir: "/srv/projects/a-fairly-long-repository-name/drizzle", files: 14 },
	catalog: { appRole: "postgres" },
	notChecked: [],
};

test("the summary line wraps at spaces on a narrow color terminal", () => {
	const ui = richUi({ color: true, animate: false, motion: false, unicode: true, depth: "256", width: 60 });
	const lines = stripAnsi(reportText(REPORT, ui)).split("\n");
	const summary = lines.filter((line) => line.length > 0).slice(0, 3);

	expect(summary.every((line) => visibleWidth(line) <= 60)).toBe(true);
	expect(lines.join(" ").replace(/\s+/g, " ")).toContain("120 files scanned");
});

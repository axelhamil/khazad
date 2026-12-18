import { entryArgv, findPackageRoot } from "@packages/agents/package-root";

/** Root of the checkout or of the installed package, resolved once from this file. */
export const PACKAGE_ROOT = findPackageRoot(import.meta.dir);

/** The argv that runs this khazad, which the autopilot puts on a spawned agent's PATH. */
export const KHAZAD_ARGV = entryArgv(PACKAGE_ROOT, "cli");

/** The argv that runs the MCP server shipped with this khazad, which `khazad mcp` starts. */
export const MCP_ARGV = entryArgv(PACKAGE_ROOT, "mcp");

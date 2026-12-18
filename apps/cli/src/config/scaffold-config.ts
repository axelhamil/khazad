import { dirname, relative, resolve } from "node:path";
import { type DrizzleConfigFacts, findDrizzleConfigs } from "@modules/drizzle/services/drizzle-configs";
import { CONFIG_VERSION, type KhazadConfig } from "@packages/contract/config";
import { findPostgresImages } from "@packages/pg/repo-images";
import { findGitRoot } from "@packages/pg/url";

const QUOTED = /["'`]([^"'`]+)["'`]/g;
const SCHEMA_FILE = /\.(ts|js|mjs|cjs)$/;

/** What `khazad init` found in the repository to fill the config with. */
export interface Scaffold {
	root: string;
	config: KhazadConfig;
	drizzleConfig: string | undefined;
	postgresImages: string[];
}

/**
 * Builds the config of a repository from its closest drizzle config (the package dir and the plain
 * schema files, never a glob) and reports the Postgres images of its compose files and Dockerfiles.
 * The database stays `env DATABASE_URL`: init never writes a URL or a secret.
 * Contract: reads files only, never throws on a repo without drizzle config or compose file.
 */
export function scaffoldConfig(cwd: string): Scaffold {
	const root = findGitRoot(cwd) ?? cwd;
	const [drizzleConfig] = findDrizzleConfigs(resolve(cwd));
	const images = findPostgresImages(root).map((image) => `${image.file}: ${image.image}:${image.tag}`);

	return {
		root,
		config: {
			schemaVersion: CONFIG_VERSION,
			database: { env: "DATABASE_URL" },
			...drizzleSection(drizzleConfig, root),
		},
		drizzleConfig: drizzleConfig && relative(root, drizzleConfig.path),
		postgresImages: images,
	};
}

/** The source text of a config file: a default export of the object, in the format `loadConfig` reads. */
export function configSource(config: KhazadConfig): string {
	return `export default ${JSON.stringify(config, null, "\t")};\n`;
}

function drizzleSection(config: DrizzleConfigFacts | undefined, root: string): Pick<KhazadConfig, "drizzle"> {
	if (!config) return {};

	const dir = dirname(config.path);
	const schema = schemaFiles(config.schema ?? "").map((file) => relative(root, resolve(dir, file)));

	return { drizzle: { repo: relative(root, dir) || ".", ...(schema.length > 0 ? { schema } : {}) } };
}

function schemaFiles(value: string): string[] {
	const files = value.startsWith("[") ? [...value.matchAll(QUOTED)].map((match) => match[1] ?? "") : [value];

	return files.filter((file) => SCHEMA_FILE.test(file));
}

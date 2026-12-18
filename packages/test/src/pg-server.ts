import { type PgServer, startContainer } from "./container.ts";

/**
 * Recreates a throwaway `postgres:<major>-alpine` server named `<base>-pg<major>` (suffixed with the
 * checkout id), for tests that compare PostgreSQL majors one container at a time; the caller stops it.
 */
export function startPgContainer(base: string, major: number): PgServer {
	return startContainer({ base: `${base}-pg${major}`, image: `postgres:${major}-alpine`, database: "khazad" });
}

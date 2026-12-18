import { eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { users } from "../schema.ts";

type Database = PgDatabase<PgQueryResultHKT>;

interface HttpRequest {
	body: Record<string, unknown>;
}

function parseProfile(body: Record<string, unknown>) {
	if (typeof body.name !== "string") throw new Error("name must be a string");

	return { name: body.name };
}

// control: the body is parsed to the writable columns first, or its fields are picked one by one.
export function renameUser(db: Database, id: number, req: HttpRequest) {
	return db.update(users).set(parseProfile(req.body)).where(eq(users.id, id));
}

export function createUser(db: Database, id: number, req: HttpRequest) {
	const profile = parseProfile(req.body);

	return db.insert(users).values({ id, email: String(req.body.email), name: profile.name, createdAt: new Date() });
}

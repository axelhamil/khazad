import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

type Database = PgDatabase<PgQueryResultHKT>;

const COLUMNS = "id, name";

// control: messages built by concatenation, SQL built by the sql`` tag or from constants only.
export async function userByEmail(db: Database, email: string) {
	const rows = await db.execute(sql`select ${sql.raw(COLUMNS)} from users where email = ${email}`);

	if (rows.length === 0) throw new Error(`user ${email} not found, select an account from the list`);

	return rows;
}

export function label(name: string) {
	return `Hello ${name}, please update your profile`;
}

export const LIST_USERS = `select ${COLUMNS} from users order by id`;

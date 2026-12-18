import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { orders } from "../schema.ts";

type Database = PgDatabase<PgQueryResultHKT>;

const SORTS = { newest: "created_at desc", oldest: "created_at asc" } as const;
const NOW = "now()";

// control: sql.raw only ever receives text fixed in the code.
export function ordersSorted(db: Database, sort: keyof typeof SORTS, ascending: boolean) {
	return db
		.select({ id: orders.id, at: sql`${sql.raw(NOW)}` })
		.from(orders)
		.orderBy(sql.raw(SORTS[sort]), sql.raw(ascending ? "id asc" : "id desc"));
}

import { eq, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { orders } from "../schema.ts";

type Database = PgDatabase<PgQueryResultHKT>;

// control: values travel as parameters (sql`` tag, query builder, placeholders).
export function ordersWithStatus(db: Database, status: string) {
	return db.execute(sql`select id, total from orders where status = ${status}`);
}

export function vacuumHint(db: Database) {
	return db.execute("select 1");
}

export function orderById(db: Database, id: number) {
	const prepared = db
		.select()
		.from(orders)
		.where(eq(orders.id, sql.placeholder("id")))
		.prepare("order_by_id");

	return Promise.all([prepared.execute({ id }), db.select().from(orders).where(eq(orders.id, id)).execute()]);
}

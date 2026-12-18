export default async ({ db, orm }) => {
	try {
		await db.execute(orm.sql`SELECT 1 / 0`);
	} catch {}
};

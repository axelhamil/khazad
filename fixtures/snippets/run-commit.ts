export default async ({ db, orm }) => {
	await db.execute(orm.sql`COMMIT`);
};

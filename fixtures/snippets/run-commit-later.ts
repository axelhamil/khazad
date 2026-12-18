export default async ({ db, orm }) => {
	await db.execute(orm.sql.raw("CREATE TABLE leak_drizzle_later(id int); SELECT 1; COMMIT"));
	return [];
};

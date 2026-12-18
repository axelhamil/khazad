export default async ({ db, orm }) => {
	await db.execute(orm.sql.raw("CREATE TABLE leak_drizzle_commented(id int)"));
	await db.execute(orm.sql.raw("/* c */ COMMIT"));
	return [];
};

export default async ({ db, orm }) => {
	await db.execute(orm.sql.raw("CREATE TABLE leak_drizzle_dollar(id int); SELECT $é$ $$ $é$; COMMIT; SELECT $$x$$"));
	return [];
};

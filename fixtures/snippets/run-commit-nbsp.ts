export default async ({ db, orm }) => {
	await db.execute(orm.sql.raw("CREATE TABLE leak_drizzle_nbsp(id int); SELECT 1 AS  $$; COMMIT; SELECT 1 AS  $$"));
	return [];
};

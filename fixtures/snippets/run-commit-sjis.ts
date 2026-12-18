export default async ({ db, orm }) => {
	await db.execute(orm.sql.raw("SET client_encoding = 'SJIS'"));
	await db.execute(orm.sql.raw("CREATE TABLE leak_drizzle_sjis(id int); SELECT E'\u0081\\'; COMMIT; SELECT 'x'"));
	return [];
};

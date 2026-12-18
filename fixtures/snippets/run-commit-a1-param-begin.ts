export default async ({ db, orm }) => {
	await db.execute(
		orm.sql.raw(
			"CREATE TABLE leak_splitter_a1(id int); CREATE FUNCTION f_a1(begin int) RETURNS int LANGUAGE sql AS 'select 1'; COMMIT; SELECT 1",
		),
	);
	return [];
};

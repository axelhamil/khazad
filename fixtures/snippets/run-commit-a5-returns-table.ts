export default async ({ db, orm }) => {
	await db.execute(
		orm.sql.raw(
			"CREATE TABLE leak_splitter_a5(id int); CREATE OR REPLACE FUNCTION f_a5() RETURNS TABLE(begin int) LANGUAGE sql AS 'select 1'; COMMIT; SELECT 1",
		),
	);
	return [];
};

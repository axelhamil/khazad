export default async ({ db, orm }) => {
	await db.execute(
		orm.sql.raw(
			"CREATE TABLE leak_splitter_a3(id int); CREATE FUNCTION begin() RETURNS int LANGUAGE sql AS 'select 1'; COMMIT; SELECT 1",
		),
	);
	return [];
};

export default async ({ db, orm }) => {
	await db.execute(
		orm.sql.raw(
			"CREATE TABLE leak_splitter_a2(id int); CREATE FUNCTION f_a2() RETURNS int LANGUAGE sql BEGIN ATOMIC SELECT 1 AS begin; END; COMMIT; SELECT 1",
		),
	);
	return [];
};

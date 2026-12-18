export default async ({ db, orm }) => {
	await db.execute(
		orm.sql.raw(
			"CREATE TABLE leak_splitter_a4(id int); CREATE PROCEDURE p_a4() LANGUAGE sql BEGIN ATOMIC SELECT 1 AS case; END; COMMIT; SELECT 1",
		),
	);
	return [];
};

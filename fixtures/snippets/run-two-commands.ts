export default async ({ db, orm }) => {
	await db.execute(orm.sql.raw("CREATE TABLE leak_two_commands(id int); SELECT 1"));
	return [];
};

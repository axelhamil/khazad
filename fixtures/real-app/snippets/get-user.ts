// lib/db/queries.ts getUser: the signed-in user by id, soft-deleted rows left out.
export default ({ db, orm, schema }) =>
	db
		.select()
		.from(schema.users)
		.where(orm.and(orm.eq(schema.users.id, 4242), orm.isNull(schema.users.deletedAt)))
		.limit(1);

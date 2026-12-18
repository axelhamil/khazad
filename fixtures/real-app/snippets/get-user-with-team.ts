// lib/db/queries.ts getUserWithTeam: a user and the id of its team.
export default ({ db, orm, schema }) =>
	db
		.select({ user: schema.users, teamId: schema.teamMembers.teamId })
		.from(schema.users)
		.leftJoin(schema.teamMembers, orm.eq(schema.users.id, schema.teamMembers.userId))
		.where(orm.eq(schema.users.id, 4242))
		.limit(1);

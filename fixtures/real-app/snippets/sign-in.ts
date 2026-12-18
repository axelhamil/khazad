// app/(login)/actions.ts signIn: the user by email with its membership and team.
export default ({ db, orm, schema }) =>
	db
		.select({ user: schema.users, team: schema.teams })
		.from(schema.users)
		.leftJoin(schema.teamMembers, orm.eq(schema.users.id, schema.teamMembers.userId))
		.leftJoin(schema.teams, orm.eq(schema.teamMembers.teamId, schema.teams.id))
		.where(orm.eq(schema.users.email, "user4242@example.com"))
		.limit(1);

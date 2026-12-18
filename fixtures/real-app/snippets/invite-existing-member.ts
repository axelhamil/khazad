// app/(login)/actions.ts inviteTeamMember: whether the invited email is already a member of the team.
export default ({ db, orm, schema }) =>
	db
		.select()
		.from(schema.users)
		.leftJoin(schema.teamMembers, orm.eq(schema.users.id, schema.teamMembers.userId))
		.where(orm.and(orm.eq(schema.users.email, "user4242@example.com"), orm.eq(schema.teamMembers.teamId, 1061)))
		.limit(1);

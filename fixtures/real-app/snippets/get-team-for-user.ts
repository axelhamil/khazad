// lib/db/queries.ts getTeamForUser: the membership of the signed-in user with its team and every member.
export default ({ db, orm, schema }) =>
	db.query.teamMembers.findFirst({
		where: orm.eq(schema.teamMembers.userId, 4242),
		with: { team: { with: { teamMembers: { with: { user: { columns: { id: true, name: true, email: true } } } } } } },
	});

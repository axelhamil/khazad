// app/(login)/actions.ts inviteTeamMember: whether a pending invitation for this email and team exists.
export default ({ db, orm, schema }) =>
	db
		.select()
		.from(schema.invitations)
		.where(
			orm.and(
				orm.eq(schema.invitations.email, "invitee4241@example.com"),
				orm.eq(schema.invitations.teamId, 1061),
				orm.eq(schema.invitations.status, "pending"),
			),
		)
		.limit(1);

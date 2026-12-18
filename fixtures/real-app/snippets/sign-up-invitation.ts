// app/(login)/actions.ts signUp: the pending invitation the sign up link carries.
export default ({ db, orm, schema }) =>
	db
		.select()
		.from(schema.invitations)
		.where(
			orm.and(
				orm.eq(schema.invitations.id, 4241),
				orm.eq(schema.invitations.email, "invitee4241@example.com"),
				orm.eq(schema.invitations.status, "pending"),
			),
		)
		.limit(1);

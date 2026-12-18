// app/api/stripe/checkout/route.ts GET: the team of that user.
export default ({ db, orm, schema }) =>
	db
		.select({ teamId: schema.teamMembers.teamId })
		.from(schema.teamMembers)
		.where(orm.eq(schema.teamMembers.userId, 4242))
		.limit(1);

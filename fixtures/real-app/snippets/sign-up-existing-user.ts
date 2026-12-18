// app/(login)/actions.ts signUp: whether the email already has an account.
export default ({ db, orm, schema }) =>
	db.select().from(schema.users).where(orm.eq(schema.users.email, "user4242@example.com")).limit(1);

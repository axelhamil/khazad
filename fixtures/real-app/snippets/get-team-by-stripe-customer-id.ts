// lib/db/queries.ts getTeamByStripeCustomerId: the team of a Stripe customer, from the Stripe webhook.
export default ({ db, orm, schema }) =>
	db.select().from(schema.teams).where(orm.eq(schema.teams.stripeCustomerId, "cus_4242")).limit(1);

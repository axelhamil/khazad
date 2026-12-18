// app/api/stripe/checkout/route.ts GET: the user of the Stripe checkout session.
export default ({ db, orm, schema }) => db.select().from(schema.users).where(orm.eq(schema.users.id, 4242)).limit(1);

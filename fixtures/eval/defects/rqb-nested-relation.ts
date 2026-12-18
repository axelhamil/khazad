// rqb-nested-relation: a user with its orders through db.query (one lateral subquery); orders.user_id has no index.
export default ({ db, orm, schema }) =>
	db.query.users.findFirst({ where: orm.eq(schema.users.id, 4242), with: { orders: true } });

// rqb-nested-relation-indexed: the same shape on invoices, whose user_id is indexed.
export default ({ db, orm, schema }) =>
	db.query.users.findFirst({ where: orm.eq(schema.users.id, 4242), with: { invoices: true } });

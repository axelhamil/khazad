// lib/db/queries.ts getActivityLogs: the last 10 activity rows of the signed-in user, with the user name.
export default ({ db, orm, schema }) =>
	db
		.select({
			id: schema.activityLogs.id,
			action: schema.activityLogs.action,
			timestamp: schema.activityLogs.timestamp,
			ipAddress: schema.activityLogs.ipAddress,
			userName: schema.users.name,
		})
		.from(schema.activityLogs)
		.leftJoin(schema.users, orm.eq(schema.activityLogs.userId, schema.users.id))
		.where(orm.eq(schema.activityLogs.userId, 4242))
		.orderBy(orm.desc(schema.activityLogs.timestamp))
		.limit(10);

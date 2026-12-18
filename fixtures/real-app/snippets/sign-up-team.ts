// app/(login)/actions.ts signUp: the team of the accepted invitation.
export default ({ db, orm, schema }) => db.select().from(schema.teams).where(orm.eq(schema.teams.id, 1061)).limit(1);

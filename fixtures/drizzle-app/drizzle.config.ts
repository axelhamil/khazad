export default {
	dialect: "postgresql",
	schema: "./src/schema.ts",
	out: "./drizzle",
	casing: "snake_case",
	migrations: { table: "__fixture_migrations", schema: "drizzle" },
};

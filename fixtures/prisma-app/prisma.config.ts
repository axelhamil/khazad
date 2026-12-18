import { defineConfig } from "prisma/config";

// No datasource: khazad never migrates, prisma migrate diff compares two schema files.
export default defineConfig({
	schema: "prisma/schema.prisma",
});

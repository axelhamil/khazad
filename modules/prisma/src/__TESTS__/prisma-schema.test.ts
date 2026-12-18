import { describe, expect, test } from "bun:test";
import { findModel, indexAttribute, parsePrismaSchema, withIndexLine } from "../domain/prisma-schema.ts";

const SCHEMA = `generator client {
  provider = "prisma-client"
  output   = "../src/generated/prisma"
}

datasource db {
  provider = "postgresql"
}

// model Ghost { id Int @id } stays a comment
model User {
  id     Int     @id
  orders Order[]

  @@map("users")
}

model Order {
  id        Int      @id
  userId    Int      @map("user_id")
  createdAt DateTime @map(name: "created_at")
  status    Status
  user      User     @relation(fields: [userId], references: [id])

  @@map("orders")
  @@schema("sales")
}

enum Status {
  PAID
}
`;

const parsed = parsePrismaSchema([{ path: "/repo/prisma/schema.prisma", text: SCHEMA }]);

describe("prisma schema", () => {
	test("a model maps to its @@map table in its @@schema, its scalar fields to their @map columns", () => {
		const order = findModel(parsed, "sales.orders");

		expect(order.name).toBe("Order");
		expect(order.fields).toEqual([
			{ name: "id", column: "id" },
			{ name: "userId", column: "user_id" },
			{ name: "createdAt", column: "created_at" },
			{ name: "status", column: "status" },
		]);
		expect(findModel(parsed, "public.users").name).toBe("User");
		expect(parsed.generators).toEqual([
			{
				name: "client",
				provider: "prisma-client",
				output: "../src/generated/prisma",
				file: "/repo/prisma/schema.prisma",
			},
		]);
		expect(parsed.provider).toBe("postgresql");
	});

	test("a table no model maps to is a usage error naming the models", () => {
		expect(() => findModel(parsed, "public.orders")).toThrow(
			"no Prisma model maps to public.orders (models: User, Order)",
		);
	});

	test("the @@index line names fields, not columns, with sort: Desc for a descending key", () => {
		const order = findModel(parsed, "sales.orders");
		const line = indexAttribute(
			order,
			[
				{ name: "user_id", order: "asc" },
				{ name: "created_at", order: "desc" },
			],
			"khazad_adv_orders_user_id_created_at_desc",
		);

		expect(line).toBe('@@index([userId, createdAt(sort: Desc)], map: "khazad_adv_orders_user_id_created_at_desc")');
		expect(() => indexAttribute(order, [{ name: "user", order: "asc" }], "x")).toThrow(
			"no scalar field mapped to the column user",
		);
	});

	test("the line goes last in the model block, the rest of the file unchanged", () => {
		const order = findModel(parsed, "sales.orders");
		const updated = withIndexLine(SCHEMA, order, '@@index([userId], map: "i")');

		expect(updated).toContain('  @@schema("sales")\n  @@index([userId], map: "i")\n}\n\nenum Status');
		expect(updated.replace('\n  @@index([userId], map: "i")', "")).toBe(SCHEMA);
	});
});

describe("prisma schema, urls and strings", () => {
	test("a // inside a string default is not a comment: @map after it still counts", () => {
		const schema = parsePrismaSchema([
			{
				path: "/repo/schema.prisma",
				text: `model User {
  id     Int    @id
  avatar String @default("https://cdn.example.com/a.png") @map("avatar_url") // trailing comment
}
`,
			},
		]);

		expect(findModel(schema, "public.User").fields).toEqual([
			{ name: "id", column: "id" },
			{ name: "avatar", column: "avatar_url" },
		]);
	});

	const MODEL = `model Order {
  id Int @id
}
`;

	test("a model without @@schema lives in the schema of the datasource url", () => {
		const literal = parsePrismaSchema([
			{
				path: "/repo/schema.prisma",
				text: `datasource db {
  provider = "postgresql"
  url      = "postgresql://u:p@localhost:5432/app?schema=app&connection_limit=5"
}
${MODEL}`,
			},
		]);

		expect(findModel(literal, "app.Order").name).toBe("Order");
	});

	test("an env() url is read from the given environment, public when it names no schema", () => {
		const files = [
			{
				path: "/repo/schema.prisma",
				text: `datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}
${MODEL}`,
			},
		];

		expect(
			findModel(parsePrismaSchema(files, { DATABASE_URL: "postgresql://h/db?schema=tenant" }), "tenant.Order").name,
		).toBe("Order");
		expect(findModel(parsePrismaSchema(files, { DATABASE_URL: "postgresql://h/db" }), "public.Order").name).toBe(
			"Order",
		);
		expect(findModel(parsePrismaSchema(files, {}), "public.Order").name).toBe("Order");
	});
});

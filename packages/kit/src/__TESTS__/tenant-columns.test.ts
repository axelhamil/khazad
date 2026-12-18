import { describe, expect, test } from "bun:test";
import { isTenantColumn, tenantColumnNames } from "../tenant-columns.ts";

const EVENTS = { schema: "app", table: "events", column: "tenant_id" };

describe("isTenantColumn", () => {
	test("a bare, table or schema qualified entry matches, another table or column does not", () => {
		expect(isTenantColumn(["tenant_id"], EVENTS)).toBe(true);
		expect(isTenantColumn(["events.tenant_id"], EVENTS)).toBe(true);
		expect(isTenantColumn(["app.events.tenant_id"], EVENTS)).toBe(true);
		expect(isTenantColumn(["orders.tenant_id", "org_id"], EVENTS)).toBe(false);
	});

	test("a schema qualified entry needs a ref that knows its schema", () => {
		expect(isTenantColumn(["app.events.tenant_id"], { table: "events", column: "tenant_id" })).toBe(false);
	});
});

describe("tenantColumnNames", () => {
	test("keeps the column part of each entry once", () => {
		expect(tenantColumnNames(["tenant_id", "events.tenant_id", "app.orders.org_id"])).toEqual(["tenant_id", "org_id"]);
	});
});

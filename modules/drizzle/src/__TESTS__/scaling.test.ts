import { describe, expect, test } from "bun:test";
import { type ScaledStatement, scalesWithData } from "../domain/scaling.ts";

function statement(counts: number[]): ScaledStatement {
	return { fingerprint: "s1:abc", sql: "select 1", counts };
}

describe("scalesWithData", () => {
	test("a count that follows the data size is flagged", () => {
		expect(scalesWithData(statement([10, 100]))).toBe(true);
	});

	test("a constant count is a bounded loop, not flagged", () => {
		expect(scalesWithData(statement([3, 3]))).toBe(false);
	});

	test("a statement that runs once at every scale is not flagged", () => {
		expect(scalesWithData(statement([1, 1]))).toBe(false);
	});

	test("a count that falls with the data size is not flagged", () => {
		expect(scalesWithData(statement([100, 10]))).toBe(false);
	});

	test("a statement absent from the smaller scale and repeated in the larger one is flagged", () => {
		expect(scalesWithData(statement([0, 40]))).toBe(true);
	});

	test("a count that doubles is flagged", () => {
		expect(scalesWithData(statement([1, 2]))).toBe(true);
	});
});

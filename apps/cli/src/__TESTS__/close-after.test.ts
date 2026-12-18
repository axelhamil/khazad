import { describe, expect, test } from "bun:test";
import { closeAfter } from "../close-after.ts";

const failingClose = async () => {
	throw new Error("close failed");
};

describe("closeAfter", () => {
	test("a failing close does not replace the error of the work", async () => {
		const work = async () => {
			throw new Error("statement failed");
		};

		await expect(closeAfter(work, failingClose)).rejects.toThrow("statement failed");
	});

	test("a failing close after a successful work is reported", async () => {
		await expect(closeAfter(async () => "done", failingClose)).rejects.toThrow("close failed");
	});
});

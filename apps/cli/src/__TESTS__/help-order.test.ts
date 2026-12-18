import { describe, expect, test } from "bun:test";
import type { Command } from "@packages/kit/command";
import { orderForHelp } from "../cli.container.ts";

function commandNamed(name: string): Command<unknown> {
	return { name, usage: name, summary: name, help: "", options: {}, run: async () => ({ text: "", json: {} }) };
}

describe("help order", () => {
	test("commands follow the listed order, whatever order the modules give", () => {
		const ordered = orderForHelp([commandNamed("b"), commandNamed("a")], ["a", "b"]);

		expect(ordered.map(({ name }) => name)).toEqual(["a", "b"]);
	});

	test("a command missing from the list fails instead of sorting first", () => {
		expect(() => orderForHelp([commandNamed("a"), commandNamed("new")], ["a"])).toThrow(
			'command "new" is not in HELP_ORDER',
		);
	});

	test("a listed name with no command fails", () => {
		expect(() => orderForHelp([commandNamed("a")], ["a", "gone"])).toThrow('HELP_ORDER lists "gone"');
	});
});

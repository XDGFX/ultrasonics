import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Component, Flow } from "@ultrasonics/plugin-sdk";
import { readmeProblems } from "./readme.ts";

const fixture = (name: string) =>
	readFile(join(import.meta.dir, "../test/fixtures/readmes", name), "utf8");

const plugin = (flow?: Flow) => ({
	name: "example",
	components: ["inputs", "outputs"] satisfies Component[],
	...(flow ? { auth: { service: "plex" as const, flow } } : {}),
});

describe("readmeProblems", () => {
	test("finds nothing wrong with a README that has a title and every section the plugin needs", async () => {
		expect(readmeProblems(plugin("token"), await fixture("complete.md"))).toEqual([]);
	});

	test("asks for a README.md when there is none", () => {
		expect(readmeProblems(plugin(), undefined)).toEqual([
			expect.stringMatching(/^example: .*README\.md/),
		]);
	});

	test.each([
		["no-title.md", "token", '"# "'],
		["two-titles.md", "token", '"# "'],
		["fenced-output.md", "token", '"## Output"'],
		["info-line-in-fence.md", "token", '"## Output"'],
		["no-connecting.md", "oauth2-pkce", '"## Connecting"'],
	] satisfies [string, Flow, string][])(
		"on %s, names the plugin and the heading to add",
		async (name, flow, quoted) => {
			const problems = readmeProblems(plugin(flow), await fixture(name));

			expect(problems).toHaveLength(1);
			expect(problems[0]).toStartWith("example: ");
			expect(problems[0]).toContain(quoted);
		},
	);

	test.each([undefined, "none"] satisfies (Flow | undefined)[])(
		"needs no ## Connecting from a plugin with %s auth",
		async (flow) => {
			expect(readmeProblems(plugin(flow), await fixture("no-connecting.md"))).toEqual([]);
		},
	);
});

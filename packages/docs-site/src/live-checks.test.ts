import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { type Direction, type Label, readLiveChecks } from "./live-checks.ts";

const fixture = (name: string) => join(import.meta.dir, "../test/fixtures/live-checks", name);

const plugins = new Map<string, readonly Direction[]>([
	["plex", ["input", "output"]],
	["spotify", ["input", "output"]],
	["lastfm", ["input", "modifier"]],
]);

const quiet = () => {};

describe("readLiveChecks", () => {
	test.each<[string, Direction, Label]>([
		["plex", "input", { kind: "live-checked", date: "2026-12-01" }],
		["plex", "output", { kind: "live-checked" }],
		["spotify", "input", { kind: "experimental" }],
		["spotify", "output", { kind: "experimental" }],
		["lastfm", "modifier", { kind: "experimental" }],
	])(
		"labels %s's %s from the table with plugin, direction and outcome columns",
		async (plugin, direction, label) => {
			const labelOf = await readLiveChecks(fixture("outcomes.md"), plugins, quiet);

			expect(labelOf(plugin, direction)).toEqual(label);
		},
	);

	test("makes every component experimental, with a warning, when the file is missing", async () => {
		const warnings: string[] = [];

		const labelOf = await readLiveChecks(fixture("absent.md"), plugins, (message) =>
			warnings.push(message),
		);

		expect(labelOf("plex", "input")).toEqual({ kind: "experimental" });
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain("absent.md");
	});

	test.each([
		["no-outcome-column.md", "plugin, direction and outcome"],
		["unknown-plugin.md", '"tidal"'],
		["unknown-direction.md", '"lastfm" has no output'],
		["unknown-outcome.md", '"mostly"'],
	])("fails on %s, naming what is wrong", async (name, named) => {
		const reading = readLiveChecks(fixture(name), plugins, quiet);

		await expect(reading).rejects.toThrow(named);
	});
});

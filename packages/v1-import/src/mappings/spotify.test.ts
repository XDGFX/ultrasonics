import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { v1ImportStore } from "@ultrasonics/db/v1-import";
import type { Plugin } from "@ultrasonics/plugin-sdk";
import { officialPlugins } from "@ultrasonics/registry";
import { importV1 } from "../index.ts";
import { REPORT_FILE } from "../report.ts";
import { buildV1Database, useImport } from "../test-support.ts";
import { notes, spotifyMapping, UNKNOWN_MODE } from "./spotify.ts";

/** The `## heading` section of the report, up to the next. */
function section(markdown: string, heading: string): string {
	const start = markdown.indexOf(`\n## ${heading}\n`);
	if (start === -1) return "";
	const end = markdown.indexOf("\n## ", start + 1);
	return markdown.slice(start, end === -1 ? undefined : end);
}

const plugins = new Map<string, Plugin>([
	["spotify", (await officialPlugins.spotify.load()).default],
]);

describe("spotifyMapping.instance", () => {
	test.each([
		["never chosen", {}],
		["left blank", { created_playlists: "" }],
		["without saved settings", undefined],
	])("an output whose created playlists were %s creates private ones", (_, v1Persistent) => {
		const mapped = spotifyMapping.instance(
			"outputs",
			{ existing_playlists: "Update" },
			v1Persistent,
		);

		expect(mapped.settings).toEqual({ existing: "update", visibility: "private" });
	});

	test("an output from before v1 had the setting appends, as it did then", () => {
		const mapped = spotifyMapping.instance("outputs", {}, { created_playlists: "Public" });

		expect(mapped.settings).toEqual({ existing: "append", visibility: "public" });
	});

	test("an input in a mode v1's releases never had is refused, not read as all playlists", () => {
		const map = () => spotifyMapping.instance("inputs", { mode: "New Saved Songs" }, undefined);

		expect(map).toThrow(UNKNOWN_MODE);
	});
});

describe("importing v1's Spotify applets", () => {
	const harness = useImport();

	const imported = async () => {
		const h = await harness();
		buildV1Database(h.v1Path, "v1-spotify.sql");
		const outcome = await importV1(h.options({ plugins }));
		const [accountId] = await v1ImportStore(h.db).accountIds();
		if (!accountId) throw new Error("no account");
		const store = h.db.storeFor(accountId);
		const applets = await store.applets.list();
		const definitionOf = (name: string) =>
			applets.find((applet) => applet.name === name)?.definition;
		const markdown = readFileSync(join(h.dataDir, REPORT_FILE), "utf8");
		return { h, outcome, store, definitionOf, markdown };
	};

	test("imports a playlists-mode input with a blank filter as all playlists", async () => {
		const { outcome, definitionOf } = await imported();

		expect(outcome).toMatchObject({ kind: "imported", imported: 4, skipped: 0 });
		expect(definitionOf("Everything")?.inputs).toEqual([
			{ plugin: "spotify", settings: { source: "all" } },
		]);
	});

	test("imports a filtered input with no playlists chosen, quoting the filter in the report", async () => {
		const { definitionOf, markdown } = await imported();

		expect(definitionOf("Disco")?.inputs).toEqual([
			{ plugin: "spotify", settings: { source: "chosen", playlists: "" } },
		]);
		const note = notes.filter("nu_disco|2020$");
		expect(note).toContain("`nu_disco|2020$`");
		expect(section(markdown, "Imported applets")).toContain(`- **Disco**\n  - ${note}\n`);
		// Only its empty choice fails the plugin's checks, so its form opens asking for links.
		expect(section(markdown, "Settings that failed their plugin's checks")).toMatch(
			/^\n## [^\n]+\n\n[^\n]+\n\n- Disco, inputs 1 \(spotify\): `playlists`: [^\n]+\n$/,
		);
	});

	test("imports a saved-mode input as liked songs under its v1 title, or v1's default", async () => {
		const { definitionOf, markdown } = await imported();

		expect(definitionOf("Saved")?.inputs).toEqual([
			{ plugin: "spotify", settings: { source: "liked", name: "Fresh saves" } },
		]);
		expect(definitionOf("Saved, untitled")?.inputs).toEqual([
			{ plugin: "spotify", settings: { source: "liked", name: "Spotify Saved Songs" } },
		]);
		// v1 ignored a saved-mode input's filter, so the report has nothing to quote.
		expect(markdown).not.toContain("left over");
	});

	test("maps each output's existing playlists, and its plugin version's created playlists to visibility", async () => {
		const { definitionOf } = await imported();

		const outputOf = (name: string) => definitionOf(name)?.outputs;
		const spotify = (settings: object) => [{ plugin: "spotify", settings }];
		expect(outputOf("Everything")).toEqual(spotify({ existing: "append", visibility: "public" }));
		expect(outputOf("Disco")).toEqual(spotify({ existing: "update", visibility: "public" }));
		expect(outputOf("Saved")).toEqual(spotify({ existing: "append", visibility: "private" }));
		expect(outputOf("Saved, untitled")).toEqual(
			spotify({ existing: "update", visibility: "private" }),
		);
	});

	test("lists Spotify to reconnect, and writes v1's auth and fuzzy ratio nowhere", async () => {
		const { h, store, markdown } = await imported();

		expect(section(markdown, "Services to reconnect")).toContain("\n- Spotify\n");
		expect(await store.credentials.get("spotify")).toBeUndefined();
		expect(await store.pluginSettings.get("spotify")).toBeUndefined();
		const marker = JSON.stringify(await v1ImportStore(h.db).marker());
		const log = JSON.stringify(h.logger.lines);
		for (const secret of ["SPOTIFY-TOKEN-9d03", "SPOTIFY-OLD-TOKEN-4b1e"]) {
			for (const text of [markdown, log, marker]) expect(text).not.toContain(secret);
		}
	});
});

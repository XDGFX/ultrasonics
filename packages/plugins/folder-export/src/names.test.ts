import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { RECORD_FILE } from "./folder-record.ts";
import { FILE_NAME_LIMIT, FOLDER_NAME_LIMIT } from "./names.ts";
import { exportOutputs, folders, songs, source } from "./test-support.ts";

/** Exports one song and gives the folder and file name it was copied to. */
async function namesFor(
	playlist: string,
	song: { title: string; artists: string[] },
	file = "song.mp3",
): Promise<{ folder: string; file: string }> {
	const { music, exportDir } = folders();
	const location = source(join(music, file), "bytes");
	await exportOutputs(songs({ name: playlist, songs: [{ ...song, location }] }), {
		dir: exportDir,
	});
	const [folder] = readdirSync(exportDir);
	if (folder === undefined) throw new Error("nothing was exported");
	const files = readdirSync(join(exportDir, folder)).filter(
		(name) => name !== RECORD_FILE && !name.endsWith(".m3u"),
	);
	return { folder, file: files[0] ?? "" };
}

describe("a song's file name", () => {
	test.each([
		["each forbidden character", 'a\\b/c:d*e?f"g<h>i|j\u0007k', "001 abcdefghijk.mp3"],
		["an emoji", "Party 🎉 Song", "001 Party Song.mp3"],
		["a Windows device name", "CON", "001 _CON.mp3"],
		["an NFD title", "Café", "001 Café.mp3"],
		["a title of only forbidden characters", "???", "001.mp3"],
	])("from %s", async (_case, title, expected) => {
		expect((await namesFor("P", { title, artists: [] })).file).toBe(expected);
	});

	test("is cut to its limit with the number and extension, at a character boundary", async () => {
		const { file } = await namesFor("P", { title: "é".repeat(300), artists: ["Ada"] });

		expect(file).toHaveLength(FILE_NAME_LIMIT);
		expect(file).toStartWith("001 Ada - éé");
		expect(file).toEndWith("é.mp3");
	});

	test.each([
		["song.MP3", "001 T.mp3"],
		["song.webm", "001 T.webm"],
		["song.toolong", "001 T"],
		["song", "001 T"],
	])("keeps %s's extension only when short", async (sourceName, expected) => {
		expect((await namesFor("P", { title: "T", artists: [] }, sourceName)).file).toBe(expected);
	});
});

describe("a playlist's folder name", () => {
	test("is cut to its limit, trailing spaces and dots stripped", async () => {
		const name = `${"a".repeat(FOLDER_NAME_LIMIT - 2)} .b`;

		expect((await namesFor(name, { title: "T", artists: [] })).folder).toBe(
			"a".repeat(FOLDER_NAME_LIMIT - 2),
		);
	});

	test.each([
		["a Windows device name", "aux", "_aux"],
		["an emoji before a dot", "🎵.mix", "mix"],
		["an NFD name", "Café", "Café"],
	])("from %s", async (_case, name, expected) => {
		expect((await namesFor(name, { title: "T", artists: [] })).folder).toBe(expected);
	});
});

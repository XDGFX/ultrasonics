import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import { join } from "node:path";
import { RECORD_FILE } from "./folder-record.ts";
import {
	cleanUp,
	errno,
	exportOutputs,
	folders,
	inodes,
	lines,
	record,
	songs,
	source,
	spies,
	spyOnCopy,
} from "./test-support.ts";

afterEach(cleanUp);

const song = (music: string, title: string) => ({
	title,
	artists: [],
	location: source(join(music, `${title}.mp3`), title),
});

describe("a playlist no longer sent", () => {
	test("has its folder removed", async () => {
		const { music, exportDir } = folders();
		const kept = { name: "Kept", songs: [song(music, "a")] };
		await exportOutputs(songs(kept, { name: "Dropped", songs: [song(music, "b")] }), {
			dir: exportDir,
		});

		await exportOutputs(songs(kept), { dir: exportDir });

		expect(readdirSync(exportDir)).toEqual(["Kept"]);
	});

	test("leaves its folder, with a warning, when the user put a file in it", async () => {
		const { music, exportDir } = folders();
		const kept = { name: "Kept", songs: [song(music, "a")] };
		await exportOutputs(songs(kept, { name: "Dropped", songs: [song(music, "b")] }), {
			dir: exportDir,
		});
		const dropped = join(exportDir, "Dropped");
		writeFileSync(join(dropped, "cover.jpg"), "the user's");

		const { logs } = await exportOutputs(songs(kept), { dir: exportDir });

		expect(readdirSync(dropped)).toEqual(["cover.jpg"]);
		expect(lines(logs, "warn")).toEqual([expect.stringContaining('"Dropped"')]);
	});

	test("removes nothing, with a warning, when the output receives no playlists", async () => {
		const { music, exportDir } = folders();
		await exportOutputs(songs({ name: "Kept", songs: [song(music, "a")] }), { dir: exportDir });
		const folder = join(exportDir, "Kept");
		const before = readdirSync(folder).sort();

		const { result, logs } = await exportOutputs(songs(), { dir: exportDir });

		expect(result.playlists).toEqual([]);
		expect(readdirSync(folder).sort()).toEqual(before);
		expect(lines(logs, "warn")).toEqual([expect.stringContaining("no playlists")]);
	});
});

describe("a playlist skipped this run", () => {
	test.each([
		["under its name", "Skipped", {}],
		["under its old name, by its id", "Renamed and skipped", { deezer: "123" }],
	])("keeps its folder untouched %s", async (_case, name, id) => {
		const { music, exportDir } = folders();
		await exportOutputs(
			songs({ name: "Skipped", id: { deezer: "123" }, songs: [song(music, "a")] }),
			{ dir: exportDir },
		);
		const folder = join(exportDir, "Skipped");
		const before = readdirSync(folder)
			.sort()
			.map((file) => [file, readFileSync(join(folder, file), "utf8")]);

		const { result } = await exportOutputs(
			songs({ name, id, songs: [{ title: "Streamed", artists: [] }] }),
			{ dir: exportDir },
		);

		expect(result.playlists[0]).toMatchObject({ status: "skipped", code: "no-locations" });
		expect(readdirSync(exportDir)).toEqual(["Skipped"]);
		expect(
			readdirSync(folder)
				.sort()
				.map((file) => [file, readFileSync(join(folder, file), "utf8")]),
		).toEqual(before);
	});
});

describe("the run's last line", () => {
	test("gives the playlists, songs and size the export folder holds from this applet", async () => {
		const { music, exportDir } = folders();
		const sized = (title: string, bytes: number) => ({
			title,
			artists: [],
			location: source(join(music, `${title}.mp3`), "x".repeat(bytes)),
		});
		const other = sized("other", 9_000);
		await exportOutputs(songs({ name: "Theirs", songs: [other] }), {
			dir: exportDir,
			appletId: "other-applet",
		});

		const { logs } = await exportOutputs(
			songs(
				{ name: "One", songs: [sized("a", 1_500), sized("b", 2_500)] },
				{ name: "Two", songs: [sized("c", 1_000)] },
				{ name: "Skipped", songs: [] },
			),
			{ dir: exportDir },
		);

		expect(lines(logs, "info").at(-1)).toMatch(/ 2 playlists .*: 3 songs, 5\.0 KB\.$/);
	});

	test("gives way to the playlists' results when the export folder can't be listed at the end", async () => {
		const { music, exportDir } = folders();
		const readdir = fs.readdir;
		let listings = 0;
		spies.push(
			spyOn(fs, "readdir").mockImplementation((async (path: string, options?: object) => {
				// The second listing of the export folder's entries is the one the last line sums.
				if (path === exportDir && options !== undefined && ++listings === 2) throw errno("EIO");
				return readdir(path, options as never);
			}) as typeof fs.readdir),
		);

		const { result, logs } = await exportOutputs(
			songs({ name: "One", songs: [song(music, "a")] }),
			{ dir: exportDir },
		);

		expect(result.playlists).toEqual([{ status: "written", playlist: 0, unmatched: [] }]);
		expect(lines(logs, "debug")).toEqual([expect.stringContaining("(EIO)")]);
	});

	test("says so when the output receives no playlists", async () => {
		const { music, exportDir } = folders();
		await exportOutputs(songs({ name: "Kept", songs: [song(music, "a")] }), { dir: exportDir });

		const { logs } = await exportOutputs(songs(), { dir: exportDir });

		expect(lines(logs, "info")).toEqual([
			expect.stringMatching(/ 1 playlist .*: 1 song, 0\.0 KB\.$/),
		]);
	});
});

describe("leftovers", () => {
	test("removes a run's temporary files from each folder of its own, and no one else's", async () => {
		const { music, exportDir } = folders();
		await exportOutputs(songs({ name: "Skipped", songs: [song(music, "a")] }), {
			dir: exportDir,
		});
		const leftover = ".ultrasonics-cut-short.tmp";
		writeFileSync(join(exportDir, "Skipped", leftover), "half");
		mkdirSync(join(exportDir, "Theirs"));
		writeFileSync(join(exportDir, "Theirs", leftover), "not ours");

		await exportOutputs(songs({ name: "Skipped", songs: [] }), { dir: exportDir });

		expect(readdirSync(join(exportDir, "Skipped"))).not.toContain(leftover);
		expect(readdirSync(join(exportDir, "Theirs"))).toEqual([leftover]);
	});
});

describe("a renamed playlist", () => {
	test("whose id matches has its folder and .m3u renamed, and nothing copied", async () => {
		const { music, exportDir } = folders();
		const tracks = [song(music, "a"), song(music, "b")];
		await exportOutputs(
			songs({ name: "Old name", id: { spotify: "other", deezer: "123" }, songs: tracks }),
			{ dir: exportDir },
		);
		const before = inodes(join(exportDir, "Old name"));
		const copy = spyOnCopy();

		const { result, logs } = await exportOutputs(
			songs({ name: "New name", id: { deezer: "123" }, songs: tracks }),
			{ dir: exportDir },
		);

		expect(result.playlists).toEqual([{ status: "written", playlist: 0, unmatched: [] }]);
		expect(copy).not.toHaveBeenCalled();
		expect(readdirSync(exportDir)).toEqual(["New name"]);
		const folder = join(exportDir, "New name");
		expect(inodes(folder)).toEqual(before);
		expect(readdirSync(folder).sort()).toEqual([
			RECORD_FILE,
			"001 a.mp3",
			"002 b.mp3",
			"New name.m3u",
		]);
		expect(record(folder)).toMatchObject({
			playlist: { name: "New name", id: { deezer: "123" } },
			playlistFile: "New name.m3u",
		});
		expect(lines(logs, "info")[0]).toBe('"New name": 2 songs, 0 copied, 0 removed');
	});

	test("fails, renaming nothing, when its old folder holds the user's file of the new .m3u's name", async () => {
		const { music, exportDir } = folders();
		const tracks = [song(music, "a")];
		await exportOutputs(songs({ name: "Old name", id: { deezer: "123" }, songs: tracks }), {
			dir: exportDir,
		});
		const old = join(exportDir, "Old name");
		writeFileSync(join(old, "New name.m3u"), "the user's");

		const { result } = await exportOutputs(
			songs({ name: "New name", id: { deezer: "123" }, songs: tracks }),
			{ dir: exportDir },
		);

		expect(result.playlists).toEqual([
			{
				status: "failed",
				playlist: 0,
				code: "write-error",
				message: expect.stringContaining(`${join(exportDir, "New name", "New name.m3u")} (EEXIST)`),
			},
		]);
		expect(readdirSync(exportDir)).toEqual(["Old name"]);
		expect(readFileSync(join(old, "New name.m3u"), "utf8")).toBe("the user's");
	});

	test.each([
		["no id it shares", { deezer: "456" }],
		["the same value in another ID space", { tidal: "123" }],
	])("with %s is copied afresh, and its old folder removed", async (_case, id) => {
		const { music, exportDir } = folders();
		const tracks = [song(music, "a")];
		await exportOutputs(songs({ name: "Old name", id: { deezer: "123" }, songs: tracks }), {
			dir: exportDir,
		});
		const copy = spyOnCopy();

		await exportOutputs(songs({ name: "New name", id, songs: tracks }), { dir: exportDir });

		expect(copy).toHaveBeenCalledTimes(1);
		expect(readdirSync(exportDir)).toEqual(["New name"]);
	});
});

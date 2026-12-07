import { afterEach, describe, expect, spyOn, test } from "bun:test";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SongDictInput } from "@ultrasonics/plugin-sdk";
import { RECORD_FILE } from "./folder-record.ts";
import { exportOutputs, folders, lines, songs, source } from "./test-support.ts";

const record = (folder: string) => JSON.parse(readFileSync(join(folder, RECORD_FILE), "utf8"));

const spies: { mockRestore(): void }[] = [];
afterEach(() => {
	for (const spy of spies.splice(0)) spy.mockRestore();
});

/** Spies on `copyFile`, passing every call through unless `failing` says otherwise. */
function spyOnCopy(failing?: (call: number, from: string) => Promise<void> | undefined) {
	const original = fs.copyFile;
	let calls = 0;
	const spy = spyOn(fs, "copyFile").mockImplementation(async (from, to, mode) => {
		calls++;
		await failing?.(calls, String(from));
		return original(from, to, mode);
	});
	spies.push(spy);
	return spy;
}

/** Whether the temporary folder tells `a` from `A`, as Linux does and macOS by default doesn't. */
const caseSensitive = (() => {
	const probe = mkdtempSync(join(tmpdir(), "ultrasonics-case-"));
	try {
		writeFileSync(join(probe, "a"), "");
		return !existsSync(join(probe, "A"));
	} finally {
		rmSync(probe, { recursive: true, force: true });
	}
})();

const errno = (code: string) => Object.assign(new Error(code), { code });

/** The song files in `folder`, by name, with the inode each has. */
const inodes = (folder: string): Record<string, number | undefined> =>
	Object.fromEntries(
		readdirSync(folder)
			.filter((name) => /^\d/.test(name))
			// readdir's order is the filesystem's: sorted on APFS, not on ext4.
			.sort()
			.map((name) => [name, statSync(join(folder, name)).ino]),
	);

describe("writing a playlist", () => {
	test("copies its files, numbered in order, beside an .m3u of their bare names and a record", async () => {
		const { music, exportDir } = folders();
		const first = join(music, "a", "first.MP3");
		const second = join(music, "b", "second.flac");
		const third = join(music, "c", "third.ogg");

		const { result, logs } = await exportOutputs(
			songs({
				name: "Road trip",
				id: { spotify: "abc" },
				songs: [
					{
						title: "Example Song",
						artists: ["First Artist"],
						durationMs: 61_400,
						location: source(first, "one"),
					},
					{
						title: "Another Song",
						artists: ["Second Artist", "Third"],
						location: source(second, "two"),
					},
					{ title: "Untitled Jam", artists: [], location: source(third, "three") },
				],
			}),
			{ dir: exportDir, appletId: "applet-1" },
		);

		expect(result).toEqual({ playlists: [{ status: "written", playlist: 0, unmatched: [] }] });
		const folder = join(exportDir, "Road trip");
		expect(readdirSync(exportDir)).toEqual(["Road trip"]);
		expect(readdirSync(folder).sort()).toEqual([
			".ultrasonics-folder-export.json",
			"001 First Artist - Example Song.mp3",
			"002 Second Artist, Third - Another Song.flac",
			"003 Untitled Jam.ogg",
			"Road trip.m3u",
		]);
		expect(readFileSync(join(folder, "001 First Artist - Example Song.mp3"), "utf8")).toBe("one");
		expect(readFileSync(join(folder, "002 Second Artist, Third - Another Song.flac"), "utf8")).toBe(
			"two",
		);
		expect(readFileSync(join(folder, "003 Untitled Jam.ogg"), "utf8")).toBe("three");
		expect(readFileSync(join(folder, "Road trip.m3u"))).toEqual(
			Buffer.from(
				"#EXTM3U\r\n" +
					"#EXTINF:61,First Artist - Example Song\r\n" +
					"001 First Artist - Example Song.mp3\r\n" +
					"#EXTINF:-1,Second Artist, Third - Another Song\r\n" +
					"002 Second Artist, Third - Another Song.flac\r\n" +
					"#EXTINF:-1,Untitled Jam\r\n" +
					"003 Untitled Jam.ogg\r\n",
			),
		);
		const recorded = { size: expect.any(Number), mtimeMs: 1_700_000_000_000 };
		expect(record(folder)).toEqual({
			version: 1,
			appletId: "applet-1",
			playlist: { name: "Road trip", id: { spotify: "abc" } },
			playlistFile: "Road trip.m3u",
			files: {
				"001 First Artist - Example Song.mp3": { source: first, ...recorded, size: 3 },
				"002 Second Artist, Third - Another Song.flac": { source: second, ...recorded, size: 3 },
				"003 Untitled Jam.ogg": { source: third, ...recorded, size: 5 },
			},
		});
		expect(lines(logs, "info")).toEqual(['"Road trip": 3 songs, 3 copied, 0 removed']);
	});
});

describe("copying", () => {
	test("numbers files with 3 digits up to 999 songs and 4 at 1,000", async () => {
		const { music, exportDir } = folders();
		const song = { title: "T", artists: ["A"], location: source(join(music, "t.mp3"), "t") };

		await exportOutputs(
			songs(
				{ name: "Long", songs: Array.from({ length: 999 }, () => song) },
				{ name: "Longer", songs: Array.from({ length: 1000 }, () => song) },
			),
			{ dir: exportDir },
		);

		const long = readdirSync(join(exportDir, "Long"));
		expect(long).toContain("001 A - T.mp3");
		expect(long).toContain("999 A - T.mp3");
		const longer = readdirSync(join(exportDir, "Longer"));
		expect(longer).toContain("0001 A - T.mp3");
		expect(longer).toContain("1000 A - T.mp3");
	});

	test("copies a repeated song once per position, and a song in two playlists into each", async () => {
		const { music, exportDir } = folders();
		const song = { title: "T", artists: [], location: source(join(music, "t.mp3"), "t") };

		await exportOutputs(
			songs({ name: "One", songs: [song, song] }, { name: "Two", songs: [song] }),
			{ dir: exportDir },
		);

		expect(Object.keys(inodes(join(exportDir, "One")))).toEqual(["001 T.mp3", "002 T.mp3"]);
		expect(Object.keys(inodes(join(exportDir, "Two")))).toEqual(["001 T.mp3"]);
		expect(readFileSync(join(exportDir, "Two", "001 T.mp3"), "utf8")).toBe("t");
	});

	test("leaves out songs with no location, a missing file or a file inside the export folder", async () => {
		const { music, exportDir } = folders();
		const inside = source(join(exportDir, "loose.mp3"), "loose");
		mkdirSync(join(music, "linked"));
		symlinkSync(exportDir, join(music, "linked", "export"));

		const { result, logs } = await exportOutputs(
			songs({
				name: "Mixed",
				songs: [
					{ title: "Kept", artists: [], location: source(join(music, "kept.mp3"), "k") },
					{ title: "Streamed", artists: ["Cy"] },
					{ title: "Gone", artists: [], location: "file:///nowhere/gone.mp3" },
					{ title: "Inside", artists: [], location: inside },
					{
						title: "Through a link",
						artists: [],
						location: `file://${join(music, "linked", "export", "loose.mp3")}`,
					},
				],
			}),
			{ dir: exportDir },
		);

		expect(result.playlists).toEqual([{ status: "written", playlist: 0, unmatched: [1, 2, 3, 4] }]);
		expect(readFileSync(join(exportDir, "Mixed", "Mixed.m3u"), "utf8")).toBe(
			"#EXTM3U\r\n#EXTINF:-1,Kept\r\n001 Kept.mp3\r\n",
		);
		expect(lines(logs, "warn")).toEqual([
			expect.stringMatching(/^"Mixed": 1 song has no music file/),
			expect.stringMatching(/^"Mixed": 1 song's .* missing or can't be read/),
			expect.stringMatching(/^"Mixed": 2 songs' .* inside the export folder/),
		]);
		expect(lines(logs, "debug")).toEqual([expect.stringContaining("/nowhere/gone.mp3")]);
	});

	test("names every file it will hold in the record before copying any", async () => {
		const { music, exportDir } = folders();
		const folder = join(exportDir, "Claimed");
		let claimed: unknown;
		spyOnCopy(async (call) => {
			if (call === 1) claimed = record(folder).files;
		});

		await exportOutputs(
			songs({
				name: "Claimed",
				songs: [
					{ title: "A", artists: [], location: source(join(music, "a.mp3"), "a") },
					{ title: "B", artists: [], location: source(join(music, "b.mp3"), "b") },
				],
			}),
			{ dir: exportDir },
		);

		expect(claimed).toEqual({ "001 A.mp3": null, "002 B.mp3": null });
	});

	test("keeps a recorded file's entry in the claim until its replacement is in place", async () => {
		const { music, exportDir } = folders();
		const folder = join(exportDir, "Replaced");
		const location = source(join(music, "a.mp3"), "a");
		const playlist = songs({ name: "Replaced", songs: [{ title: "A", artists: [], location }] });
		await exportOutputs(playlist, { dir: exportDir });
		const before = record(folder).files;
		source(join(music, "a.mp3"), "b", 1_700_000_100_000);
		let claimed: unknown;
		spyOnCopy(async () => {
			claimed = record(folder).files;
		});

		await exportOutputs(playlist, { dir: exportDir });

		expect(claimed).toEqual(before);
	});

	test.if(caseSensitive)(
		"fails a playlist whose file name differs only in case from a recorded one and is the user's",
		async () => {
			const { music, exportDir } = folders();
			const playlist = (title: string) =>
				songs({
					name: "Cased",
					songs: [{ title, artists: [], location: source(join(music, "a.mp3"), "a") }],
				});
			await exportOutputs(playlist("a"), { dir: exportDir });
			const folder = join(exportDir, "Cased");
			writeFileSync(join(folder, "001 A.mp3"), "the user's");

			const { result } = await exportOutputs(playlist("A"), { dir: exportDir });

			expect(result.playlists[0]).toMatchObject({ status: "failed", code: "write-error" });
			expect(readFileSync(join(folder, "001 A.mp3"), "utf8")).toBe("the user's");
		},
	);

	test("leaves out a song whose file can't be read while copying", async () => {
		const { music, exportDir } = folders();
		const vanishing = join(music, "b.mp3");
		spyOnCopy(async (_call, from) => {
			if (from === vanishing) rmSync(vanishing);
		});

		const { result, logs } = await exportOutputs(
			songs({
				name: "Vanishing",
				songs: [
					{ title: "A", artists: [], location: source(join(music, "a.mp3"), "a") },
					{ title: "B", artists: [], location: source(vanishing, "b") },
				],
			}),
			{ dir: exportDir },
		);

		expect(result.playlists).toEqual([{ status: "written", playlist: 0, unmatched: [1] }]);
		const folder = join(exportDir, "Vanishing");
		expect(readdirSync(folder).sort()).toEqual([RECORD_FILE, "001 A.mp3", "Vanishing.m3u"]);
		expect(Object.keys(record(folder).files)).toEqual(["001 A.mp3"]);
		expect(lines(logs, "warn")).toEqual([
			expect.stringMatching(/^"Vanishing": 1 song's .* couldn't be read while copying/),
		]);
	});

	test("fails a playlist whose file name a file the user put there already has", async () => {
		const { music, exportDir } = folders();
		const location = source(join(music, "a.mp3"), "a");
		const playlist = { name: "Mine", songs: [{ title: "A", artists: [], location }] };
		await exportOutputs(songs(playlist), { dir: exportDir });
		const folder = join(exportDir, "Mine");
		writeFileSync(join(folder, "002 B.mp3"), "the user's");

		const { result } = await exportOutputs(
			songs({
				...playlist,
				songs: [
					...playlist.songs,
					{ title: "B", artists: [], location: source(join(music, "b.mp3"), "b") },
				],
			}),
			{ dir: exportDir },
		);

		expect(result.playlists).toEqual([
			{
				status: "failed",
				playlist: 0,
				code: "write-error",
				message: expect.stringContaining(`${join(folder, "002 B.mp3")} (EEXIST)`),
			},
		]);
		expect(readFileSync(join(folder, "002 B.mp3"), "utf8")).toBe("the user's");
	});
});

describe("a second run", () => {
	const songA = (music: string) => ({
		title: "A",
		artists: [],
		location: source(join(music, "a.mp3"), "aaa"),
	});
	const songB = (music: string) => ({
		title: "B",
		artists: [],
		location: source(join(music, "b.flac"), "bbbb"),
	});
	const songC = (music: string) => ({
		title: "C",
		artists: [],
		location: source(join(music, "c.ogg"), "ccccc"),
	});

	test("with nothing changed, copies and renames nothing", async () => {
		const { music, exportDir } = folders();
		const input = songs({ name: "Same", songs: [songA(music), songB(music)] });
		await exportOutputs(input, { dir: exportDir });
		const folder = join(exportDir, "Same");
		const before = inodes(folder);
		const copy = spyOnCopy();
		const rename = spyOn(fs, "rename");
		spies.push(rename);

		const { result, logs } = await exportOutputs(input, { dir: exportDir });

		expect(result.playlists).toEqual([{ status: "written", playlist: 0, unmatched: [] }]);
		expect(copy).not.toHaveBeenCalled();
		const renamedTo = rename.mock.calls.map(([, to]) => String(to));
		expect(renamedTo.sort()).toEqual([
			join(folder, RECORD_FILE),
			join(folder, RECORD_FILE),
			join(folder, "Same.m3u"),
		]);
		expect(inodes(folder)).toEqual(before);
		expect(lines(logs, "info")).toEqual(['"Same": 2 songs, 0 copied, 0 removed']);
	});

	test("renames a reordered playlist's files without copying, when two songs swap places", async () => {
		const { music, exportDir } = folders();
		const [a, b, c] = [songA(music), songB(music), songC(music)];
		await exportOutputs(songs({ name: "Swap", songs: [a, b, c] }), { dir: exportDir });
		const folder = join(exportDir, "Swap");
		const before = inodes(folder);
		const copy = spyOnCopy();

		await exportOutputs(songs({ name: "Swap", songs: [b, a, c] }), { dir: exportDir });

		expect(copy).not.toHaveBeenCalled();
		expect(inodes(folder)).toEqual({
			"001 B.flac": before["002 B.flac"],
			"002 A.mp3": before["001 A.mp3"],
			"003 C.ogg": before["003 C.ogg"],
		});
		expect(readFileSync(join(folder, "001 B.flac"), "utf8")).toBe("bbbb");
		expect(readFileSync(join(folder, "Swap.m3u"), "utf8")).toBe(
			"#EXTM3U\r\n#EXTINF:-1,B\r\n001 B.flac\r\n#EXTINF:-1,A\r\n002 A.mp3\r\n#EXTINF:-1,C\r\n003 C.ogg\r\n",
		);
		expect(Object.keys(record(folder).files).sort()).toEqual([
			"001 B.flac",
			"002 A.mp3",
			"003 C.ogg",
		]);
	});

	test.each([
		["size", "a new size", 1_700_000_000_000],
		["mtime", "aaa", 1_700_000_100_000],
	])("copies a source whose %s changed again", async (_change, bytes, mtimeMs) => {
		const { music, exportDir } = folders();
		const a = songA(music);
		await exportOutputs(songs({ name: "Changed", songs: [a] }), { dir: exportDir });
		source(join(music, "a.mp3"), bytes, mtimeMs);
		const copy = spyOnCopy();

		const { logs } = await exportOutputs(songs({ name: "Changed", songs: [a] }), {
			dir: exportDir,
		});

		expect(copy).toHaveBeenCalledTimes(1);
		expect(readFileSync(join(exportDir, "Changed", "001 A.mp3"), "utf8")).toBe(bytes);
		expect(record(join(exportDir, "Changed")).files["001 A.mp3"].mtimeMs).toBe(mtimeMs);
		expect(lines(logs, "info")).toEqual(['"Changed": 1 song, 1 copied, 0 removed']);
	});

	test("removes the file of a song that left the playlist, and not a file the user added", async () => {
		const { music, exportDir } = folders();
		const [a, b] = [songA(music), songB(music)];
		await exportOutputs(songs({ name: "Shrinking", songs: [a, b] }), { dir: exportDir });
		const folder = join(exportDir, "Shrinking");
		writeFileSync(join(folder, "cover.jpg"), "the user's");

		const { logs } = await exportOutputs(songs({ name: "Shrinking", songs: [a] }), {
			dir: exportDir,
		});

		expect(readdirSync(folder).sort()).toEqual([
			RECORD_FILE,
			"001 A.mp3",
			"Shrinking.m3u",
			"cover.jpg",
		]);
		expect(Object.keys(record(folder).files)).toEqual(["001 A.mp3"]);
		expect(lines(logs, "info")).toEqual(['"Shrinking": 1 song, 0 copied, 1 removed']);
	});

	test("reuses a file a cut-short run put in place, and removes its temporary files", async () => {
		const { music, exportDir } = folders();
		const a = songA(music);
		await exportOutputs(songs({ name: "Cut", songs: [a] }), { dir: exportDir });
		const folder = join(exportDir, "Cut");
		const claimed = record(folder);
		writeFileSync(
			join(folder, RECORD_FILE),
			JSON.stringify({ ...claimed, files: { "001 A.mp3": null } }),
		);
		writeFileSync(join(folder, ".ultrasonics-cut-short.tmp"), "half");
		const copy = spyOnCopy();

		await exportOutputs(songs({ name: "Cut", songs: [a] }), { dir: exportDir });

		expect(copy).not.toHaveBeenCalled();
		expect(readdirSync(folder).sort()).toEqual([RECORD_FILE, "001 A.mp3", "Cut.m3u"]);
		expect(record(folder)).toEqual(claimed);
	});
});

describe("skipping a playlist", () => {
	test.each([
		["empty", "Nothing", "no songs"],
		["no-locations", "Streamed", "a song with no file"],
		["invalid-name", "???", "a song with a file"],
		["duplicate-name", "FIRST", "a song with a file"],
	])("gives %s and writes nothing", async (code, name, content) => {
		const { music, exportDir } = folders();
		const withFile = [{ title: "T", artists: [], location: source(join(music, "t.mp3"), "t") }];
		const byContent: Record<string, SongDictInput["playlists"][number]["songs"]> = {
			"no songs": [],
			"a song with no file": [{ title: "S", artists: ["Cy"] }],
			"a song with a file": withFile,
		};

		const { result } = await exportOutputs(
			songs({ name: "First", songs: withFile }, { name, songs: byContent[content] ?? [] }),
			{ dir: exportDir },
		);

		expect(result.playlists[1]).toEqual({
			status: "skipped",
			playlist: 1,
			code,
			message: expect.any(String),
		});
		expect(readdirSync(exportDir)).toEqual(["First"]);
	});

	test.each([
		["the user made", () => undefined],
		["another applet's export made", () => "other-applet"],
	])("gives folder-taken for a folder %s, and touches nothing", async (_who, owner) => {
		const { music, exportDir } = folders();
		const playlist = {
			name: "Road trip",
			songs: [{ title: "T", artists: [], location: source(join(music, "t.mp3"), "t") }],
		};
		const folder = join(exportDir, "Road trip");
		const appletId = owner();
		if (appletId === undefined) {
			mkdirSync(folder);
			writeFileSync(join(folder, "mine.txt"), "the user's");
		} else {
			await exportOutputs(songs(playlist), { dir: exportDir, appletId });
		}
		const before = readdirSync(folder).map((name) => [
			name,
			readFileSync(join(folder, name), "utf8"),
		]);

		const { result } = await exportOutputs(
			songs({ ...playlist, songs: [...playlist.songs, ...playlist.songs] }),
			{ dir: exportDir, appletId: "applet" },
		);

		expect(result.playlists).toEqual([
			{
				status: "skipped",
				playlist: 0,
				code: "folder-taken",
				message: expect.stringContaining('"Road trip"'),
			},
		]);
		expect(
			readdirSync(folder).map((name) => [name, readFileSync(join(folder, name), "utf8")]),
		).toEqual(before);
	});
});

describe("running out of space", () => {
	test("fails the playlist and each later one that needs a copy, and writes one that needs none", async () => {
		const { music, exportDir } = folders();
		const song = (title: string) => ({
			title,
			artists: [],
			location: source(join(music, `${title}.mp3`), title),
		});
		const [a, b, c, d, e, f, g] = [
			song("a"),
			song("b"),
			song("c"),
			song("d"),
			song("e"),
			song("f"),
			song("g"),
		] as const;
		await exportOutputs(
			songs(
				{ name: "Full", songs: [a] },
				{ name: "Later", songs: [d] },
				{ name: "Unchanged", songs: [e] },
			),
			{ dir: exportDir },
		);
		const full = join(exportDir, "Full");
		const oldM3u = readFileSync(join(full, "Full.m3u"));
		const copy = spyOnCopy(async (call) => {
			if (call === 2) throw errno("ENOSPC");
		});

		const { result } = await exportOutputs(
			songs(
				{ name: "Full", songs: [a, b, c, f] },
				{ name: "Later", songs: [d, g] },
				{ name: "Unchanged", songs: [e] },
			),
			{ dir: exportDir },
		);

		expect(result.playlists).toEqual([
			{
				status: "failed",
				playlist: 0,
				code: "disk-full",
				// The copy that ran out and the one after it.
				message: expect.stringMatching(/"Full"\. 2 of/),
			},
			{
				status: "failed",
				playlist: 1,
				code: "disk-full",
				message: expect.stringContaining('"Later"'),
			},
			{ status: "written", playlist: 2, unmatched: [] },
		]);
		expect(copy).toHaveBeenCalledTimes(2);
		expect(readdirSync(full).sort()).toEqual([RECORD_FILE, "001 a.mp3", "002 b.mp3", "Full.m3u"]);
		expect(readFileSync(join(full, "Full.m3u"))).toEqual(oldM3u);
		expect(Object.keys(record(full).files).sort()).toEqual(["001 a.mp3", "002 b.mp3"]);
		expect(readdirSync(join(exportDir, "Later")).sort()).toEqual([
			RECORD_FILE,
			"001 d.mp3",
			"Later.m3u",
		]);
	});

	test("treats EDQUOT as running out of space", async () => {
		const { music, exportDir } = folders();
		spyOnCopy(async () => {
			throw errno("EDQUOT");
		});

		const { result } = await exportOutputs(
			songs({
				name: "Quota",
				songs: [{ title: "T", artists: [], location: source(join(music, "t.mp3"), "t") }],
			}),
			{ dir: exportDir },
		);

		expect(result.playlists[0]).toMatchObject({ status: "failed", code: "disk-full" });
		expect(readdirSync(join(exportDir, "Quota"))).toEqual([RECORD_FILE]);
	});
});

describe("the export folder", () => {
	test.each([
		["missing", (dir: string) => join(dir, "absent"), "doesn't exist."],
		[
			"a file",
			(dir: string) => {
				writeFileSync(join(dir, "file"), "");
				return join(dir, "file");
			},
			"isn't a folder.",
		],
	])("throws when it is %s", async (_kind, make, ending) => {
		const { exportDir } = folders();
		const dir = make(exportDir);

		expect(exportOutputs(songs({ name: "P", songs: [] }), { dir })).rejects.toThrow(
			`The export folder ${dir} ${ending}`,
		);
	});
});

import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import { join } from "node:path";
import { RECORD_FILE } from "./folder-record.ts";
import {
	cleanUp,
	errno,
	exportOutputs,
	folders,
	lines,
	songs,
	source,
	spies,
	spyOnCopy,
	spyOnStatfs,
} from "./test-support.ts";

afterEach(cleanUp);

const sized = (music: string, title: string, bytes: number) => ({
	title,
	artists: [],
	location: source(join(music, `${title}.mp3`), "x".repeat(bytes)),
});

describe("checking the space first", () => {
	test("fails every playlist that needs a copy when short, copying nothing, and writes the rest", async () => {
		const { music, exportDir } = folders();
		const [a, b] = [sized(music, "a", 1_000), sized(music, "b", 1_000)];
		await exportOutputs(songs({ name: "Reordered", songs: [a, b] }), { dir: exportDir });
		spyOnStatfs(4_000);
		const copy = spyOnCopy();

		const { result } = await exportOutputs(
			songs(
				{ name: "New", songs: [sized(music, "c", 2_000)] },
				{ name: "Reordered", songs: [b, a] },
				{ name: "Also new", songs: [sized(music, "d", 3_000)] },
			),
			{ dir: exportDir },
		);

		const short = {
			status: "failed" as const,
			code: "disk-full",
			message: expect.stringMatching(/needs 5\.0 KB .* has 4\.0 KB\.$/),
		};
		expect(result.playlists).toEqual([
			{ ...short, playlist: 0 },
			{ status: "written", playlist: 1, unmatched: [] },
			{ ...short, playlist: 2 },
		]);
		expect(copy).not.toHaveBeenCalled();
		expect(readdirSync(exportDir)).toEqual(["Reordered"]);
		expect(readdirSync(join(exportDir, "Reordered")).sort()).toEqual([
			RECORD_FILE,
			"001 b.mp3",
			"002 a.mp3",
			"Reordered.m3u",
		]);
	});

	test("counts the space removing a playlist no longer sent frees", async () => {
		const { music, exportDir } = folders();
		await exportOutputs(songs({ name: "Dropped", songs: [sized(music, "a", 5_000)] }), {
			dir: exportDir,
		});
		spyOnStatfs(1_000);

		const { result } = await exportOutputs(
			songs({ name: "New", songs: [sized(music, "b", 5_000)] }),
			{ dir: exportDir },
		);

		expect(result.playlists).toEqual([{ status: "written", playlist: 0, unmatched: [] }]);
		expect(readdirSync(exportDir)).toEqual(["New"]);
	});

	test("is skipped, with a debug line, when statfs fails", async () => {
		const { music, exportDir } = folders();
		spyOnStatfs(errno("ENOSYS"));

		const { result, logs } = await exportOutputs(
			songs({ name: "New", songs: [sized(music, "a", 1_000)] }),
			{ dir: exportDir },
		);

		expect(result.playlists).toEqual([{ status: "written", playlist: 0, unmatched: [] }]);
		expect(lines(logs, "debug")).toEqual([expect.stringContaining("(ENOSYS)")]);
	});
});

describe("a write cut short after reused files were renamed", () => {
	/** A playlist of A and B, exported, then reordered with a new song C whose copy fails. */
	async function reorderedThenFull(
		music: string,
		exportDir: string,
		beforeSecondRun = () => {},
		code = "ENOSPC",
	) {
		const [a, b, c] = [sized(music, "a", 10), sized(music, "b", 20), sized(music, "c", 30)];
		await exportOutputs(songs({ name: "Gap", songs: [a, b] }), { dir: exportDir });
		beforeSecondRun();
		spyOnCopy(async () => {
			throw errno(code);
		});
		return exportOutputs(songs({ name: "Gap", songs: [b, a, c] }), { dir: exportDir });
	}

	test("by another error still rewrites the old .m3u to the files' new names", async () => {
		const { music, exportDir } = folders();

		const { result } = await reorderedThenFull(music, exportDir, undefined, "EPERM");

		expect(result.playlists[0]).toMatchObject({ status: "failed", code: "write-error" });
		expect(readFileSync(join(exportDir, "Gap", "Gap.m3u"), "utf8")).toBe(
			"#EXTM3U\r\n#EXTINF:-1,a\r\n002 a.mp3\r\n#EXTINF:-1,b\r\n001 b.mp3\r\n",
		);
	});

	test("part-way through the renames leaves out of the old .m3u the files not in place", async () => {
		const { music, exportDir } = folders();
		const folder = join(exportDir, "Gap");
		const rename = fs.rename;

		const { result } = await reorderedThenFull(music, exportDir, () => {
			spies.push(
				spyOn(fs, "rename").mockImplementation(async (from, to) => {
					if (String(to) === join(folder, "001 b.mp3")) throw errno("EIO");
					return rename(from, to);
				}),
			);
		});

		expect(result.playlists[0]).toMatchObject({ status: "failed", code: "write-error" });
		expect(readFileSync(join(folder, "Gap.m3u"), "utf8")).toBe("#EXTM3U\r\n");
	});

	test("rewrites the old .m3u to the names its files now have", async () => {
		const { music, exportDir } = folders();

		const { result } = await reorderedThenFull(music, exportDir);

		expect(result.playlists[0]).toMatchObject({ status: "failed", code: "disk-full" });
		const folder = join(exportDir, "Gap");
		expect(readFileSync(join(folder, "Gap.m3u"), "utf8")).toBe(
			"#EXTM3U\r\n#EXTINF:-1,a\r\n002 a.mp3\r\n#EXTINF:-1,b\r\n001 b.mp3\r\n",
		);
		expect(readdirSync(folder).sort()).toEqual([RECORD_FILE, "001 b.mp3", "002 a.mp3", "Gap.m3u"]);
	});

	test("removes the old .m3u when it can't be rewritten", async () => {
		const { music, exportDir } = folders();
		const writeFile = fs.writeFile;

		const { result } = await reorderedThenFull(music, exportDir, () => {
			spies.push(
				spyOn(fs, "writeFile").mockImplementation(async (path, data, options) => {
					if (String(data).startsWith("#EXTM3U")) throw errno("ENOSPC");
					return writeFile(path, data, options);
				}),
			);
		});

		expect(result.playlists[0]).toMatchObject({ status: "failed", code: "disk-full" });
		expect(readdirSync(join(exportDir, "Gap")).sort()).toEqual([
			RECORD_FILE,
			"001 b.mp3",
			"002 a.mp3",
		]);
	});
});

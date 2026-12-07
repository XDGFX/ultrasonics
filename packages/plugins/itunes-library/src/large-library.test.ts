import { afterAll, expect, test } from "bun:test";
import { closeSync, openSync, statSync, writeSync } from "node:fs";
import { join } from "node:path";
import { plist, readInputs, Scratch } from "./test-support.ts";

const scratch = new Scratch();
afterAll(() => scratch.cleanUp());

const trackCount = 60_000;
const playlistCount = 300;
const entryCount = 100_000;
/** What a read may add to the process's resident memory (spec #352, "The large library"). */
const budget = 256 * 1024 * 1024;

/** A file track with every key a real export gives one, its `Location` 40 characters long. */
function track(id: number): string {
	const location = `file:///music/library/${String(id).padStart(14, "0")}.mp3`;
	return `
		<key>${id}</key>
		<dict>
			<key>Track ID</key><integer>${id}</integer>
			<key>Name</key><string>Generated Song ${id} &#38; Friends</string>
			<key>Artist</key><string>Generated Artist ${id % 500}</string>
			<key>Album Artist</key><string>Generated Artist ${id % 500}</string>
			<key>Composer</key><string>Generated Composer ${id % 300}</string>
			<key>Album</key><string>Generated Album ${id % 4000}</string>
			<key>Genre</key><string>Electronic</string>
			<key>Kind</key><string>MPEG audio file</string>
			<key>Size</key><integer>${4_000_000 + id}</integer>
			<key>Total Time</key><integer>${180_000 + id}</integer>
			<key>Disc Number</key><integer>1</integer>
			<key>Disc Count</key><integer>1</integer>
			<key>Track Number</key><integer>${(id % 12) + 1}</integer>
			<key>Track Count</key><integer>12</integer>
			<key>Year</key><integer>${1960 + (id % 60)}</integer>
			<key>Date Modified</key><date>2024-05-06T07:08:09Z</date>
			<key>Date Added</key><date>2024-05-06T07:08:09Z</date>
			<key>Bit Rate</key><integer>320</integer>
			<key>Sample Rate</key><integer>44100</integer>
			<key>Play Count</key><integer>${id % 40}</integer>
			<key>Play Date</key><integer>3787654321</integer>
			<key>Play Date UTC</key><date>2024-01-02T03:04:05Z</date>
			<key>Skip Count</key><integer>2</integer>
			<key>Skip Date</key><date>2024-01-02T03:04:05Z</date>
			<key>Release Date</key><date>2001-02-03T04:05:06Z</date>
			<key>Normalization</key><integer>1234</integer>
			<key>Artwork Count</key><integer>1</integer>
			<key>Sort Album</key><string>Generated Album ${id % 4000}</string>
			<key>Sort Artist</key><string>Generated Artist ${id % 500}</string>
			<key>Sort Name</key><string>Generated Song ${id}</string>
			<key>Persistent ID</key><string>${id.toString(16).toUpperCase().padStart(16, "0")}</string>
			<key>Track Type</key><string>File</string>
			<key>Location</key><string>${location}</string>
			<key>File Folder Count</key><integer>5</integer>
			<key>Library Folder Count</key><integer>1</integer>
		</dict>`;
}

/** Writes the library in chunks, so the test never holds it whole either. */
function writeLibrary(path: string): void {
	const [head, tail] = plist("<!-- tracks -->", []).split("<!-- tracks -->") as [string, string];
	const [beforePlaylists, end] = tail.split("</array>") as [string, string];
	const fd = openSync(path, "w");
	try {
		writeSync(fd, head);
		for (let start = 1; start <= trackCount; start += 1000) {
			const ids = Array.from({ length: 1000 }, (_, offset) => start + offset);
			writeSync(fd, ids.map(track).join(""));
		}
		writeSync(fd, beforePlaylists.replace("<array>", "<array>\n"));
		let next = 0;
		for (let index = 0; index < playlistCount; index++) {
			const size =
				Math.floor(entryCount / playlistCount) + (index < entryCount % playlistCount ? 1 : 0);
			const items = Array.from({ length: size }, () => {
				const id = (next++ % trackCount) + 1;
				return `\t\t\t\t<dict>\n\t\t\t\t\t<key>Track ID</key><integer>${id}</integer>\n\t\t\t\t</dict>\n`;
			});
			writeSync(
				fd,
				`\t\t<dict>
			<key>Playlist ID</key><integer>${10_000 + index}</integer>
			<key>Playlist Persistent ID</key><string>${(0xc0000 + index).toString(16).toUpperCase().padStart(16, "0")}</string>
			<key>All Items</key><true/>
			<key>Name</key><string>Generated Playlist ${index}</string>
			<key>Playlist Items</key>
			<array>
${items.join("")}			</array>
		</dict>
`,
			);
		}
		writeSync(fd, `</array>${end}`);
	} finally {
		closeSync(fd);
	}
}

test("reads a library of about 100 MB within the memory budget", async () => {
	const file = join(scratch.root, "Library.xml");
	writeLibrary(file);
	expect(statSync(file).size).toBeGreaterThan(90 * 1024 * 1024);

	Bun.gc(true);
	const start = process.memoryUsage().rss;
	let peak = start;
	const sampler = setInterval(() => {
		peak = Math.max(peak, process.memoryUsage().rss);
	}, 25);
	let read: Awaited<ReturnType<typeof readInputs>>;
	try {
		read = await readInputs({ file });
	} finally {
		clearInterval(sampler);
	}
	peak = Math.max(peak, process.memoryUsage().rss);

	expect(read.songs.playlists).toHaveLength(playlistCount);
	const songs = read.songs.playlists.reduce((sum, playlist) => sum + playlist.songs.length, 0);
	expect(songs).toBe(entryCount);
	expect(read.songs.playlists[0]?.songs[0]?.title).toBe("Generated Song 1 & Friends");
	expect(peak - start).toBeLessThanOrEqual(budget);
}, 60_000);

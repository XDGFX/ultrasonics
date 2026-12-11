import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { chmodSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
	fromFileUri,
	type SongDictInput,
	type SongInput,
	toFileUri,
} from "@ultrasonics/plugin-sdk";
import { lines, macFiles, macMusicFolder, plist, readInputs, Scratch } from "./test-support.ts";

let scratch: Scratch;
afterEach(() => scratch?.cleanUp());

const library = "itunes:A1B2C3D4E5F60718";

/** The Mac fixture in a temporary folder, with every music file it names except `Lost Track`. */
function seedMac(): { file: string; mapping: Record<string, string> } {
	scratch = new Scratch();
	for (const path of Object.values(macFiles)) scratch.song(path);
	return {
		file: scratch.fixture("music-mac.xml"),
		mapping: { playlistRoot: macMusicFolder, localRoot: scratch.music },
	};
}

const at = (relative: string) => toFileUri(join(scratch.music, relative));
const names = (songs: SongDictInput) => songs.playlists.map((playlist) => playlist.name);

function macSongs() {
	return {
		roadSong: {
			title: "Road Song",
			artists: ["The Example Band"],
			album: "Long Drives",
			date: "2019",
			durationMs: 215000,
			location: at(macFiles.roadSong),
			id: { [library]: "1A2B3C4D5E6F7081" },
		},
		nightBus: {
			title: "Night Bus",
			artists: ["Fête Club"],
			album: "After Hours",
			location: at(macFiles.nightBus),
			id: { [library]: "1A2B3C4D5E6F7082" },
		},
		sunMoon: {
			title: "Sun + Moon",
			artists: ["Rock & Roll Society"],
			album: "Heavens",
			date: "2003",
			durationMs: 180500,
			location: at(macFiles.sunMoon),
			id: { [library]: "1A2B3C4D5E6F7083" },
		},
		minorBlues: {
			title: "C# Minor Blues",
			artists: ["Rock & Roll Society"],
			album: "Heavens",
			location: at(macFiles.minorBlues),
			id: { [library]: "1A2B3C4D5E6F7084" },
		},
		streamed: {
			title: "Streamed Hit",
			artists: ["Cloud Singer"],
			album: "Online Only",
			date: "2024",
			durationMs: 201000,
			id: { [library]: "1A2B3C4D5E6F7085" },
		},
		untitled: {
			title: "untitled demo",
			artists: [],
			durationMs: 95000,
			location: at(macFiles.untitled),
			id: { [library]: "1A2B3C4D5E6F7087" },
		},
		lost: {
			title: "Lost Track",
			artists: ["Nobody Copied"],
			id: { [library]: "1A2B3C4D5E6F7089" },
		},
		saltPepper: {
			title: "Salt & Pepper & Co",
			artists: ["Duo"],
			date: "1998",
			durationMs: 150000,
			location: at(macFiles.saltPepper),
			id: { [library]: "1A2B3C4D5E6F708A" },
		},
	} satisfies Record<string, SongInput>;
}

describe("reading a library from Music on a Mac", () => {
	test("gives the user's own playlists in file order, each song in order with repeats kept", async () => {
		const { file, mapping } = seedMac();
		const { songs } = await readInputs({ file }, mapping);
		const song = macSongs();
		expect(songs).toEqual({
			version: 1,
			playlists: [
				{
					name: "Road Trip North",
					description: "Up the coast",
					id: { [library]: "B000000000000006" },
					songs: [song.nightBus, song.roadSong, song.nightBus],
				},
				{
					name: "Road Trip South",
					id: { [library]: "B000000000000007" },
					songs: [song.minorBlues, song.sunMoon],
				},
				{ name: "90's Music", id: { [library]: "B000000000000008" }, songs: [song.saltPepper] },
				{
					name: "Mixed Bag",
					id: { [library]: "B00000000000000A" },
					songs: [song.streamed, song.untitled, song.lost, song.saltPepper],
				},
				{ name: "Chill", id: { [library]: "B00000000000000D" }, songs: [song.nightBus] },
				{ name: "chill", id: { [library]: "B00000000000000E" }, songs: [song.sunMoon] },
				{
					name: "Rock & Roll",
					description: "Loud & proud",
					id: { [library]: "B00000000000000F" },
					songs: [song.minorBlues],
				},
			],
		});
	});
});

describe("which playlists are read", () => {
	test("leaves out the master library, built-in lists, folders and hidden playlists, saying nothing", async () => {
		const { file, mapping } = seedMac();
		const { songs, logs } = await readInputs({ file }, mapping);
		const leftOut = ["Library", "Music", "Purchased", "Downloaded", "Road Trips", "Genius"];
		for (const name of [...leftOut, "Hidden Extras"]) {
			expect(names(songs)).not.toContain(name);
			expect(logs.filter((entry) => entry.message.includes(`"${name}"`))).toEqual([]);
		}
		// A smart playlist iTunes made, with a Distinguished Kind of 200.
		expect(names(songs)).toContain("90's Music");
	});

	test("skips an empty playlist, and reads every playlist of one name, warning of each", async () => {
		const { file, mapping } = seedMac();
		const { songs, logs } = await readInputs({ file }, mapping);
		expect(names(songs)).not.toContain("Nothing Here");
		expect(lines(logs, "warn")).toContain(`Skipped "Nothing Here": it has no songs.`);
		expect(names(songs).filter((name) => name.toLowerCase() === "chill")).toHaveLength(2);
		expect(lines(logs, "warn")).toContain(
			`2 playlists are named "Chill". All were read, so an output may write only one of them.`,
		);
	});

	test("the filter matches whole names, whatever their case", async () => {
		const { file, mapping } = seedMac();
		const { songs, logs } = await readInputs({ file, filter: "ROAD TRIP north, chil?" }, mapping);
		expect(names(songs)).toEqual(["Road Trip North", "Chill", "chill"]);
		expect(lines(logs, "warn").filter((line) => line.startsWith("The filter"))).toEqual([]);
	});

	test("a filter matching no playlist warns, and a folder's name matches none", async () => {
		const { file, mapping } = seedMac();
		for (const filter of ["road", "Road Trips"]) {
			const { songs, logs } = await readInputs({ file, filter }, mapping);
			expect(songs.playlists).toEqual([]);
			expect(lines(logs, "warn")).toEqual([
				`The filter "${filter}" matched no playlist in ${file}.`,
			]);
		}
	});

	test("a single exported playlist reads like a library", async () => {
		const { mapping } = seedMac();
		const file = scratch.fixture("one-playlist.xml");
		const { songs } = await readInputs({ file }, mapping);
		const song = macSongs();
		expect(songs.playlists).toEqual([
			{
				name: "Road Trip South",
				id: { [library]: "B000000000000007" },
				songs: [song.minorBlues, song.sunMoon],
			},
		]);
	});
});

describe("songs", () => {
	test("logs each playlist read, and counts web addresses, missing tracks and untitled ones", async () => {
		const { file, mapping } = seedMac();
		const { logs } = await readInputs({ file, filter: "mixed bag" }, mapping);
		expect(lines(logs, "info")).toEqual([`Read "Mixed Bag": 4 songs`]);
		expect(lines(logs, "warn")).toContain(
			`In "Mixed Bag", skipped 1 web addresses, 1 songs not in the library and 1 songs without a title.`,
		);
	});

	test("leaves out the parts of the skips line that are 0", async () => {
		scratch = new Scratch();
		const file = scratch.write(
			"Library.xml",
			plist(
				`<key>1</key><dict><key>Name</key><string>Radio</string><key>Track Type</key><string>URL</string></dict>
				<key>2</key><dict><key>Name</key><string>Kept</string></dict>`,
				[{ name: "Some", items: [1, 2, 3, 3] }],
			),
		);
		const { logs } = await readInputs({ file });
		expect(lines(logs, "warn")).toContain(
			`In "Some", skipped 1 web addresses and 2 songs not in the library.`,
		);
	});

	test("keeps songs with no file, saying how many per playlist", async () => {
		const { file, mapping } = seedMac();
		const { songs, logs } = await readInputs({ file, filter: "mixed bag" }, mapping);
		const located = songs.playlists[0]?.songs.map((song) => song.location !== undefined);
		expect(located).toEqual([false, true, false, true]);
		expect(lines(logs, "warn")).toContain(
			`"Mixed Bag": 2 of 4 songs have no music file ultrasonics can see, so they carry no location. Put the local music database after this input to find them by their tags.`,
		);
		expect(lines(logs, "debug")).toEqual([
			`"Mixed Bag": looked for ${join(scratch.music, "Nobody Copied/Lost Track.mp3")}`,
		]);
	});

	test("when no song has a file, points at the music folders and the library's own", async () => {
		const { file } = seedMac();
		const { songs, logs } = await readInputs({ file, filter: "road trip south" });
		expect(songs.playlists[0]?.songs.every((song) => song.location === undefined)).toBe(true);
		expect(lines(logs, "warn")).toEqual([
			`"Road Trip South": 2 of 2 songs have no music file ultrasonics can see, so they carry no location. Put the local music database after this input to find them by their tags. If your music is somewhere else on the computer running ultrasonics, or in Docker inside the container, check the music folders in this plugin's settings. The library says its music was in /Users/sam/Music/Music/Media.localized/.`,
		]);
		expect(lines(logs, "debug")).toEqual([
			`"Road Trip South": looked for ${macMusicFolder}/${macFiles.minorBlues}, ${macMusicFolder}/${macFiles.sunMoon}`,
		]);
	});

	test("leaves out the library's music folder when the file names none", async () => {
		const { mapping } = seedMac();
		const file = scratch.fixture("itunes-windows.xml");
		const { logs } = await readInputs({ file, filter: "weekend" }, mapping);
		expect(lines(logs, "warn")).toEqual([
			`"Weekend": 1 of 1 songs have no music file ultrasonics can see, so they carry no location. Put the local music database after this input to find them by their tags. If your music is somewhere else on the computer running ultrasonics, or in Docker inside the container, check the music folders in this plugin's settings.`,
		]);
	});

	test("finds a file stored under its composed name from a decomposed location", async () => {
		const { file, mapping } = seedMac();
		// Removed first: a Mac's file system takes either form as the same name.
		rmSync(join(scratch.music, macFiles.nightBus));
		const composed = scratch.song(macFiles.nightBus.normalize("NFC"));
		const { songs } = await readInputs({ file, filter: "chill" }, mapping);
		const location = songs.playlists[0]?.songs[0]?.location;
		expect(location).toBeDefined();
		expect(fromFileUri(location ?? "")?.normalize("NFC")).toBe(composed);
	});

	test("reads a library from iTunes on Windows, mapping its drive paths", async () => {
		scratch = new Scratch();
		// Stored decomposed, though the library writes it composed.
		const ferry = scratch.song("Fête Club/Morning Ferry.mp3".normalize("NFD"));
		const file = scratch.fixture("itunes-windows.xml");
		const { songs } = await readInputs(
			{ file },
			{ playlistRoot: "C:/Users/Sam/Music/iTunes/iTunes Media/Music", localRoot: scratch.music },
		);
		const windows = "itunes:0F1E2D3C4B5A6978";
		expect(songs.playlists[0]).toEqual({
			name: "Weekend",
			id: { [windows]: "C000000000000002" },
			songs: [
				{
					title: "Morning Ferry",
					artists: ["Fête Club"],
					album: "Harbour",
					date: "2011",
					durationMs: 242000,
					location: expect.any(String),
					id: { [windows]: "9F8E7D6C5B4A3921" },
				},
			],
		});
		const location = songs.playlists[0]?.songs[0]?.location ?? "";
		expect(fromFileUri(location)?.normalize("NFD")).toBe(ferry);
	});

	test("maps a network share's location from a music folder given as a UNC path", async () => {
		scratch = new Scratch();
		const shared = scratch.song("Network Artist/Shared Song.mp3");
		const file = scratch.fixture("itunes-windows.xml");
		const { songs } = await readInputs(
			{ file, filter: "from the nas" },
			{ playlistRoot: "\\\\nas\\music", localRoot: scratch.music },
		);
		expect(songs.playlists[0]?.songs[0]?.location).toBe(toFileUri(shared));
	});
});

describe("a file that can't be read", () => {
	const notALibrary = (file: string) =>
		`${file} isn't a library or playlist exported from Music or iTunes as XML. A playlist exported as M3U is read by the local playlists input.`;
	const notXml = (file: string, line: number) =>
		`${file} couldn't be read as XML near line ${line}. Export it from Music or iTunes again.`;

	test("a missing file", async () => {
		scratch = new Scratch();
		const file = join(scratch.root, "Library.xml");
		await expect(readInputs({ file })).rejects.toThrow(`The library file ${file} doesn't exist.`);
	});

	test("a folder", async () => {
		scratch = new Scratch();
		await expect(readInputs({ file: scratch.root })).rejects.toThrow(
			`${scratch.root} is a folder. Choose the .xml file you exported.`,
		);
	});

	// Skipped as root, which reads anything, and on Windows, where chmod can't stop a file being read.
	test.skipIf(process.getuid?.() === 0 || process.platform === "win32")(
		"a file it may not open",
		async () => {
			scratch = new Scratch();
			const file = scratch.fixture("one-playlist.xml");
			chmodSync(file, 0o000);
			await expect(readInputs({ file })).rejects.toThrow(
				`Couldn't open the library file ${file} (EACCES).`,
			);
		},
	);

	test("a library cut off mid-track", async () => {
		scratch = new Scratch();
		const file = scratch.fixture("broken.xml");
		await expect(readInputs({ file })).rejects.toThrow(notXml(file, 55));
	});

	test("a property list that isn't a library", async () => {
		scratch = new Scratch();
		const file = scratch.fixture("not-a-library.xml");
		await expect(readInputs({ file })).rejects.toThrow(notALibrary(file));
	});

	test("XML that isn't a property list", async () => {
		scratch = new Scratch();
		const file = scratch.write("Library.xml", "<html><body>Library</body></html>\n");
		await expect(readInputs({ file })).rejects.toThrow(notALibrary(file));
	});

	test("a playlist exported as M3U", async () => {
		scratch = new Scratch();
		const file = scratch.write("Library.xml", "#EXTM3U\n/music/a.mp3\n");
		await expect(readInputs({ file })).rejects.toThrow(notXml(file, 1));
	});

	test("a reference XML doesn't define", async () => {
		scratch = new Scratch();
		const tracks = "\n<key>1</key><dict><key>Name</key><string>Caf&eacute;</string></dict>";
		const file = scratch.write("Library.xml", plist(tracks, [{ name: "Some", items: [1] }]));
		await expect(readInputs({ file })).rejects.toThrow(notXml(file, 7));
	});

	test("reads past a DTD at an address it can't reach, fetching nothing", async () => {
		scratch = new Scratch();
		const tracks = "<key>1</key><dict><key>Name</key><string>Kept</string></dict>";
		const library = plist(tracks, [{ name: "Some", items: [1] }], '"http://dtd.invalid/plist.dtd"');
		const file = scratch.write("Library.xml", library);
		const fetches = spyOn(globalThis, "fetch");
		try {
			const { songs } = await readInputs({ file });
			expect(names(songs)).toEqual(["Some"]);
			expect(fetches).not.toHaveBeenCalled();
		} finally {
			fetches.mockRestore();
		}
	});
});

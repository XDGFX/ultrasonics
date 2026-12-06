import { afterEach, describe, expect, test } from "bun:test";
import {
	type FakeOptions,
	type FakeSubsonic,
	type Flavour,
	failed,
	morningPlaylistId,
	ok,
	on,
	parametersOf,
	type Route,
	startFakeSubsonic,
} from "../test/fake-subsonic.ts";
import { passwordGrant, readInputs, warnings } from "../test/run-plugin.ts";
import { idSpace as idSpaceOf } from "./id-space.ts";

const fakes: FakeSubsonic[] = [];
afterEach(async () => {
	await Promise.all(fakes.splice(0).map((fake) => fake.stop()));
});

function serve(options: FakeOptions = {}): FakeSubsonic {
	const fake = startFakeSubsonic(options);
	fakes.push(fake);
	return fake;
}

const read = (server: FakeSubsonic, instance: Record<string, unknown>) =>
	readInputs(instance, passwordGrant(server));

/** The ids of the playlists whose songs were requested, in order. */
const playlistsRead = (server: FakeSubsonic) =>
	server.requests
		.filter((request) => request.endpoint === "getPlaylist")
		.map((request) => parametersOf(request).get("id"));

/** Answers `getPlaylist` for the playlist `id` with `answer`, leaving every other request alone. */
function playlist(id: string, answer: () => Response): Route {
	return (request) =>
		request.endpoint === "getPlaylist" && parametersOf(request).get("id") === id
			? answer()
			: undefined;
}

// `getPlaylists.json`, in the server's order.
const twice = ["800000002", "800000003"] as const;
const smartId = "800000004";
const sharedId = "800000005";

describe("reading playlists", () => {
	test.each<Flavour>(["navidrome", "gonic", "legacy"])(
		"all reads every playlist %s lists, smart and other users' public ones included, in its order",
		async (flavour) => {
			const server = serve({ flavour });
			const idSpace = idSpaceOf(server.url);

			const { songs } = await read(server, { source: "all" });

			expect(songs.playlists.map((playlist) => [playlist.name, playlist.id])).toEqual([
				["Morning", { [idSpace]: morningPlaylistId }],
				["Twice", { [idSpace]: twice[0] }],
				["Twice", { [idSpace]: twice[1] }],
				["Recently Added", { [idSpace]: smartId }],
				["Shared Mix", { [idSpace]: sharedId }],
			]);
			expect(songs.playlists[0]?.songs.map((song) => song.title)).toEqual([
				"Low Tide",
				"Night Bus",
				"Paper Boats",
			]);
		},
	);

	test("a playlist is emitted with its comment as description, and none when the comment is blank", async () => {
		const server = serve();
		server.addPlaylist({ name: "Blank", comment: "   " });
		server.addPlaylist({ name: "Padded", comment: "  For the road  " });

		const { songs } = await read(server, {
			source: "chosen",
			playlists: "Morning, Twice, Blank, Padded",
		});

		expect(songs.playlists.map((playlist) => playlist.description)).toEqual([
			"Songs for the first coffee",
			undefined,
			undefined,
			undefined,
			"For the road",
		]);
		expect(songs.playlists[1]).not.toHaveProperty("description");
		expect(songs.playlists[3]).not.toHaveProperty("description");
	});

	test("a playlist whose answer has no entry is emitted with no songs", async () => {
		const server = serve();

		const { songs, logs } = await read(server, { source: "chosen", playlists: "Shared Mix" });

		expect(songs.playlists).toEqual([
			{ name: "Shared Mix", id: { [idSpaceOf(server.url)]: sharedId }, songs: [] },
		]);
		expect(warnings(logs)).toEqual([]);
	});

	test("the list is asked for once, for the connected user and no other", async () => {
		const server = serve();

		await read(server, { source: "all" });

		const listings = server.requests.filter((request) => request.endpoint === "getPlaylists");
		expect(listings).toHaveLength(1);
		expect(listings.map((request) => parametersOf(request).has("username"))).toEqual([false]);
	});
});

describe("choosing playlists", () => {
	test("all leaves out the playlists exclude names, ignoring case", async () => {
		const server = serve();

		const { songs } = await read(server, { source: "all", exclude: "twice, RECENTLY*" });

		expect(songs.playlists.map((playlist) => playlist.name)).toEqual(["Morning", "Shared Mix"]);
	});

	test("chosen reads each pattern's matches in the order the patterns are given", async () => {
		const server = serve();

		const { songs } = await read(server, {
			source: "chosen",
			playlists: "shared*, tw?ce, morning",
		});

		expect(playlistsRead(server)).toEqual([sharedId, ...twice, morningPlaylistId]);
		expect(songs.playlists.map((playlist) => playlist.name)).toEqual([
			"Shared Mix",
			"Twice",
			"Twice",
			"Morning",
		]);
	});

	test("chosen reads a playlist two patterns match once, at its first", async () => {
		const server = serve();

		const { songs } = await read(server, {
			source: "chosen",
			playlists: "Shared Mix, Morning, *mix, S*",
		});

		expect(songs.playlists.map((playlist) => playlist.name)).toEqual(["Shared Mix", "Morning"]);
		expect(playlistsRead(server)).toEqual([sharedId, morningPlaylistId]);
	});

	test("chosen warns of a pattern that matches nothing, and reads the rest", async () => {
		const server = serve();

		const { songs, logs } = await read(server, { source: "chosen", playlists: "Gym*, Morning" });

		expect(songs.playlists.map((playlist) => playlist.name)).toEqual(["Morning"]);
		expect(warnings(logs)).toEqual([expect.stringContaining('"Gym*"')]);
	});

	test("chosen reads each playlist that shares a plain name, with a warning", async () => {
		const server = serve();

		const { songs, logs } = await read(server, { source: "chosen", playlists: "TWICE" });

		expect(playlistsRead(server)).toEqual([...twice]);
		expect(songs.playlists).toHaveLength(2);
		expect(warnings(logs)).toEqual([expect.stringContaining('"TWICE"')]);
	});

	test("a pattern with a wildcard matching several playlists reads them without a warning", async () => {
		const server = serve();

		const { songs, logs } = await read(server, { source: "chosen", playlists: "Twic*" });

		expect(songs.playlists).toHaveLength(2);
		expect(warnings(logs)).toEqual([]);
	});

	test("no songs are requested for a playlist the settings drop (#15)", async () => {
		const server = serve();

		await read(server, { source: "chosen", playlists: "Morning" });
		await read(server, { source: "all", exclude: "Morning, Twice, Shared*" });

		expect(playlistsRead(server)).toEqual([morningPlaylistId, smartId]);
	});
});

describe("mapping a song", () => {
	/** Reads one playlist holding `children`, added to the library as given. */
	async function readSongs(...children: Record<string, unknown>[]) {
		const server = serve();
		const songIds = children.map((child, index) => {
			const id = `song-${index}`;
			server.addSong({ id, isDir: false, ...child });
			return id;
		});
		server.addPlaylist({ name: "Mapped", songIds });
		const { songs, logs } = await read(server, { source: "chosen", playlists: "Mapped" });
		return { songs: songs.playlists[0]?.songs ?? [], logs, idSpace: idSpaceOf(server.url) };
	}

	test("a fully tagged song carries every field the server has, and never a location", async () => {
		const server = serve();

		const { songs } = await read(server, { source: "chosen", playlists: "Morning" });

		// `search3.json`'s second song, which `getPlaylist.json` holds second.
		expect(songs.playlists[0]?.songs[1]).toEqual({
			title: "Night Bus",
			artists: ["Ada Marsh", "Tom Vale"],
			album: "Harbour Lights",
			durationMs: 187_000,
			date: "2019",
			isrc: "QZTST1900002",
			explicit: true,
			id: {
				[idSpaceOf(server.url)]: "300000102",
				musicbrainz: "0f6b7a52-3c1d-4e8f-9a2b-5d7c1e4f8a02",
			},
		});
	});

	test("a song the server has nothing more for carries its title, no artists and its id", async () => {
		const { songs, idSpace } = await readSongs({
			title: "Bare",
			// What Navidrome sends for an untagged file.
			isrc: [],
			musicBrainzId: "",
			explicitStatus: "",
			artists: [],
			duration: 0,
			path: "Unknown/Bare.mp3",
		});

		expect(songs).toEqual([{ title: "Bare", artists: [], id: { [idSpace]: "song-0" } }]);
	});

	test("structured artists come first, then the artist string, then none", async () => {
		const { songs } = await readSongs(
			{ title: "Structured", artist: "A & B", artists: [{ id: "1", name: "A" }, { name: "B" }] },
			{ title: "Unnamed credits", artist: "A & B", artists: [{ id: "1" }, { name: " " }] },
			{ title: "String only", artist: "A & B" },
			{ title: "Blank", artist: "  " },
		);

		expect(songs.map((song) => song.artists)).toEqual([["A", "B"], ["A & B"], ["A & B"], []]);
	});

	test("the ISRC is the first the server gives that is one", async () => {
		const { songs } = await readSongs(
			{ title: "Second is valid", isrc: ["not-an-isrc", "gb-ayE-05-00607", "USRC17607839"] },
			{ title: "None valid", isrc: ["", "nope"] },
		);

		expect(songs.map((song) => song.isrc)).toEqual(["GBAYE0500607", undefined]);
	});

	test("explicit follows explicitStatus, and is absent for anything else", async () => {
		const { songs } = await readSongs(
			{ title: "Explicit", explicitStatus: "explicit" },
			{ title: "Clean", explicitStatus: "clean" },
			{ title: "Unknown", explicitStatus: "" },
			{ title: "Unset" },
		);

		expect(songs.map((song) => song.explicit)).toEqual([true, false, undefined, undefined]);
	});

	test("id.musicbrainz is set only for a UUID", async () => {
		const uuid = "189002E7-3285-4e2e-92a3-7f6c30d407a2";
		const { songs, idSpace } = await readSongs(
			{ title: "Tagged", musicBrainzId: uuid },
			{ title: "Not a UUID", musicBrainzId: "mbid:189002e7" },
		);

		expect(songs.map((song) => song.id)).toEqual([
			{ [idSpace]: "song-0", musicbrainz: uuid },
			{ [idSpace]: "song-1" },
		]);
	});

	test("a year becomes the date, and a year that isn't one is left out", async () => {
		const { songs } = await readSongs({ title: "Dated", year: 1997 }, { title: "Year 0", year: 0 });

		expect(songs.map((song) => song.date)).toEqual(["1997", undefined]);
	});

	test("a directory and an untitled entry are skipped with one warning, and the rest read", async () => {
		const { songs, logs } = await readSongs(
			{ title: "Kept" },
			{ title: "A folder", isDir: true },
			{ artist: "Nobody" },
			{ title: "   " },
			{ title: "Also kept" },
		);

		expect(songs.map((song) => song.title)).toEqual(["Kept", "Also kept"]);
		// One line for the playlist, naming it, the three skipped and each reason's count.
		expect(warnings(logs)).toEqual([expect.stringMatching(/"Mapped".*\b3\b.*\b1\b.*\b2\b/)]);
		const info = logs.filter((entry) => entry.level === "info").map((entry) => entry.message);
		expect(info).toEqual([expect.stringMatching(/"Mapped".*\b2\b.*\b3\b/)]);
	});
});

describe("failures", () => {
	test("a playlist deleted before its songs are read (error 70) is skipped with a warning", async () => {
		// The list still names a playlist the server has lost, so reading it is the fake's own error 70.
		const stale = [
			{ id: "gone", name: "Gone" },
			{ id: morningPlaylistId, name: "Morning" },
		];
		const server = serve({
			routes: [on("getPlaylists", () => ok({ playlists: { playlist: stale } }))],
		});

		const { songs, logs } = await read(server, { source: "all" });

		expect(playlistsRead(server)).toEqual(["gone", morningPlaylistId]);
		expect(songs.playlists.map((playlist) => playlist.name)).toEqual(["Morning"]);
		expect(warnings(logs)).toEqual([expect.stringContaining('"Gone"')]);
	});

	test.each([40, 44])(
		"error %d on a playlist throws invalid-credentials rather than skipping it",
		async (code) => {
			const server = serve({ routes: [playlist(twice[0], () => failed(code))] });

			await expect(read(server, { source: "all" })).rejects.toMatchObject({
				code: "invalid-credentials",
			});
			expect(playlistsRead(server)).toEqual([morningPlaylistId, twice[0]]);
		},
	);

	test.each<[string, () => Response, Record<string, unknown>]>([
		["another Subsonic error", () => failed(50), { code: "service-error", subsonicCode: 50 }],
		[
			"an HTTP error",
			() => new Response("", { status: 500 }),
			{ code: "service-error", status: 500 },
		],
	])("%s on a playlist throws", async (_, answer, expected) => {
		const server = serve({ routes: [playlist(twice[0], answer)] });

		await expect(read(server, { source: "all" })).rejects.toMatchObject(expected);
	});
});

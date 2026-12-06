import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	type LogEntry,
	type SongDictInput,
	type SongInput,
	toFormSchema,
} from "@ultrasonics/plugin-sdk";
import {
	type FakeOptions,
	type FakeSubsonic,
	type Flavour,
	failed,
	fakeApiKey,
	fakePassword,
	fakeUsername,
	generatedId,
	generatedSong,
	morningPlaylistId,
	ok,
	on,
	parametersOf,
	type RecordedRequest,
	type Route,
	signedIn,
} from "../test/fake-subsonic.ts";
import {
	configDirs,
	fakeServers,
	type Grant,
	logged,
	passwordGrant,
	writeOutputs,
} from "../test/run-plugin.ts";
import { idSpace } from "./id-space.ts";
import subsonic from "./index.ts";
import { batchSizes } from "./playlist-output.ts";
import { maxLibrarySongs, pageSize } from "./song-library.ts";
import { grantFields, SubsonicClient, SubsonicError } from "./subsonic-client.ts";

const startFake = fakeServers();
const configDir = configDirs();

const started: FakeSubsonic[] = [];
function serve(options?: FakeOptions): FakeSubsonic {
	const fake = startFake(options);
	started.push(fake);
	return fake;
}

// Holds whatever a test does: a replace with no song would empty the playlist on Gonic and not on
// Navidrome, and one with a name would rename it on Gonic.
afterEach(() => {
	const replaces = started
		.splice(0)
		.flatMap((fake) => fake.requests.filter((request) => request.endpoint === "createPlaylist"))
		.map(parametersOf)
		.filter((parameters) => parameters.has("playlistId"));
	for (const replace of replaces) {
		expect(replace.getAll("songId").length).toBeGreaterThan(0);
		expect(replace.has("name")).toBe(false);
	}
});

const endpoints = (requests: RecordedRequest[]) => requests.map((request) => request.endpoint);

/** The parameters of each library page asked for, in order. */
const searches = (server: FakeSubsonic) =>
	server.requests.filter((request) => request.endpoint === "search3").map(parametersOf);

/** Every request that could change a playlist. */
const writes = (server: FakeSubsonic) =>
	server.requests.filter((request) =>
		["createPlaylist", "updatePlaylist"].includes(request.endpoint),
	);

/** A song that came from `server`: it carries the server's own id and nothing else to match on. */
function own(server: FakeSubsonic, id: string): SongInput {
	return { title: "Carried by its id", artists: [], id: { [idSpace(server.url)]: id } };
}

/** A song no library in these tests holds. */
const stranger: SongInput = { title: "Nowhere To Be Found", artists: ["Nobody At All"] };

/** Runs the output with its default settings against `grant`'s server. */
function write(
	grant: Grant,
	playlists: SongDictInput["playlists"],
	instance: Record<string, unknown> = {},
	logs: LogEntry[] = [],
) {
	return writeOutputs({ playlists }, instance, grant, { configDir: configDir(), logs });
}

test("the settings are `existing` alone, appending by default, and update carries a warning for the form", () => {
	const schema = subsonic.instanceSettings.outputs;

	expect(schema.parse({})).toEqual({ existing: "append" });
	expect(toFormSchema(schema)).toMatchObject({
		ok: true,
		jsonSchema: { properties: { existing: { warning: expect.any(String) } } },
	});
});

describe("before anything is written", () => {
	test("a server that isn't OpenSubsonic is misconfigured, and gets no request after the ping", async () => {
		const server = serve({ flavour: "legacy" });

		const run = write(passwordGrant(server.url), [{ name: "Mix", songs: [stranger] }]);

		await expect(run).rejects.toMatchObject({ name: "SubsonicError", code: "misconfigured" });
		expect(endpoints(signedIn(server.requests))).toEqual(["ping"]);
	});

	test("when no playlist has a song, each is skipped as empty and the library is never read", async () => {
		const server = serve();

		const { result } = await write(passwordGrant(server.url), [
			{ name: "First", songs: [] },
			{ name: "Second", songs: [] },
		]);

		expect(result).toEqual({
			playlists: [
				{ status: "skipped", playlist: 0, code: "empty", message: expect.any(String) },
				{ status: "skipped", playlist: 1, code: "empty", message: expect.any(String) },
			],
		});
		expect(endpoints(signedIn(server.requests))).toEqual(["ping"]);
	});
});

describe("reading the library", () => {
	test("asks search3 for everything, 500 songs a page, until a page comes back empty", async () => {
		const server = serve();
		for (let n = 0; n < 1200; n++) server.addSong(generatedSong(n));
		const logs: LogEntry[] = [];

		const { result } = await write(
			passwordGrant(server.url),
			[{ name: "Mix", songs: [own(server, generatedId(1199))] }],
			{},
			logs,
		);

		// The song on the last full page was found, so the read reached it.
		expect(result).toEqual({ playlists: [{ status: "written", playlist: 0, unmatched: [] }] });
		const pages = searches(server);
		expect(pages.map((page) => Number(page.get("songOffset")))).toEqual([
			0,
			pageSize,
			2 * pageSize,
			1206,
		]);
		for (const page of pages) {
			expect(page.get("query")).toBe('""');
			expect(page.get("songCount")).toBe(String(pageSize));
			expect(page.get("artistCount")).toBe("0");
			expect(page.get("albumCount")).toBe("0");
		}
		expect(logged(logs, "info")).toContainEqual(
			expect.stringMatching(/1206 songs in 4 requests.* \d+(\.\d+)? s/),
		);
	});

	test("a server that caps the page size is still read in full, advancing by what each page held", async () => {
		const server = serve({ maxPageSize: 100 });
		for (let n = 0; n < 250; n++) server.addSong(generatedSong(n));

		const { result } = await write(passwordGrant(server.url), [
			{ name: "Mix", songs: [own(server, generatedId(249))] },
		]);

		expect(result).toEqual({ playlists: [{ status: "written", playlist: 0, unmatched: [] }] });
		expect(searches(server).map((page) => page.get("songOffset"))).toEqual([
			"0",
			"100",
			"200",
			"256",
		]);
	});

	test("a server that repeats a page ends the read, with each song held once", async () => {
		const songs = [generatedSong(1), generatedSong(2)];
		const server = serve({ routes: [on("search3", () => ok({ searchResult3: { song: songs } }))] });
		for (const song of songs) server.addSong(song);
		const logs: LogEntry[] = [];

		const { result } = await write(
			passwordGrant(server.url),
			[{ name: "Mix", songs: [own(server, generatedId(2))] }],
			{},
			logs,
		);

		expect(result).toEqual({ playlists: [{ status: "written", playlist: 0, unmatched: [] }] });
		expect(searches(server).map((page) => page.get("songOffset"))).toEqual(["0", "2"]);
		expect(logged(logs, "info")).toContainEqual(expect.stringMatching(/2 songs in 2 requests/));
	});

	test("a library the server reports past the ceiling is refused before the read, naming both counts", async () => {
		const reported = maxLibrarySongs + 1;
		const scanStatus = () => ok({ scanStatus: { scanning: false, count: reported } });
		const server = serve({ routes: [on("getScanStatus", scanStatus)] });

		const refusal = await write(passwordGrant(server.url), [
			{ name: "Mix", songs: [stranger] },
		]).catch((error: unknown) => error);

		expect(refusal).toBeInstanceOf(SubsonicError);
		expect((refusal as SubsonicError).code).toBe("service-error");
		expect((refusal as SubsonicError).message).toContain(String(reported));
		expect((refusal as SubsonicError).message).toContain(String(maxLibrarySongs));
		expect(searches(server)).toEqual([]);
		expect(writes(server)).toEqual([]);
	});

	test("a server that can't report its count is still read in full", async () => {
		const notFound = () => new Response("not found", { status: 404 });
		const server = serve({ routes: [on("getScanStatus", notFound)] });
		for (let n = 0; n < 600; n++) server.addSong(generatedSong(n));

		const { result } = await write(passwordGrant(server.url), [
			{ name: "Mix", songs: [own(server, generatedId(599))] },
		]);

		expect(result).toEqual({ playlists: [{ status: "written", playlist: 0, unmatched: [] }] });
	});

	test("a library past the ceiling throws, naming the count, before any playlist is touched", async () => {
		// Pages far larger than asked for, so the ceiling is passed in a dozen requests.
		const perPage = 50_000;
		let next = 0;
		const page = () => {
			const song = Array.from({ length: perPage }, () => ({ id: String(next++), title: "x" }));
			return ok({ searchResult3: { song } });
		};
		const server = serve({ routes: [on("search3", page)] });

		const run = write(passwordGrant(server.url), [{ name: "Mix", songs: [stranger] }]);

		await expect(run).rejects.toThrow(String(maxLibrarySongs + perPage));
		expect(searches(server)).toHaveLength(maxLibrarySongs / perPage + 1);
		expect(writes(server)).toEqual([]);
	});

	test("a failed read throws before any playlist is touched", async () => {
		const failure = () => new Response("down", { status: 503 });
		const server = serve({
			routes: [
				(request) => (searches(server).length === 2 ? on("search3", failure)(request) : undefined),
			],
		});
		for (let n = 0; n < 600; n++) server.addSong(generatedSong(n));

		const run = write(passwordGrant(server.url), [
			{ name: "Mix", songs: [own(server, generatedId(1))] },
		]);

		await expect(run).rejects.toMatchObject({ code: "service-error", status: 503 });
		expect(endpoints(server.requests)).not.toContain("getPlaylist");
		expect(writes(server)).toEqual([]);
	});
});

/** The fixture library's songs, by what the tests use them for (`test/fixtures/search3.json`). */
const library = {
	/** Has an ISRC and a MusicBrainz id. */
	lowTide: "300000101",
	nightBus: "300000102",
	/** Has neither an ISRC nor a MusicBrainz id. */
	paperBoats: "300000103",
	glassHouses: "300000104",
	senoritaLuna: "300000105",
	staticLive: "300000106",
};

/** Songs from elsewhere that the fixture library plainly holds, by their fields alone. */
const elsewhere = {
	lowTide: {
		title: "Low Tide",
		artists: ["Ada Marsh"],
		album: "Harbour Lights",
		durationMs: 214_000,
	},
	paperBoats: {
		title: "Paper Boats",
		artists: ["The Quiet Hours"],
		album: "Paper Boats",
		durationMs: 242_000,
	},
	glassHouses: {
		title: "Glass Houses",
		artists: ["The Quiet Hours"],
		album: "Paper Boats",
		durationMs: 199_000,
	},
} satisfies Record<string, SongInput>;

/** The one playlist the server holds under `name`. */
function held(server: FakeSubsonic, name: string) {
	const [only, ...others] = server.playlists().filter((playlist) => playlist.name === name);
	if (only === undefined || others.length > 0) throw new Error(`not one playlist called ${name}`);
	return only;
}

describe("matching a song", () => {
	test.each<[string, (server: FakeSubsonic) => SongInput, string]>([
		[
			"a shared ISRC",
			() => ({ title: "Marea Baja", artists: ["A. M."], isrc: "QZTST1900001" }),
			library.lowTide,
		],
		[
			"a shared MusicBrainz id",
			() => ({
				title: "Autobus Nocturno",
				artists: ["T. V."],
				id: { musicbrainz: "0f6b7a52-3c1d-4e8f-9a2b-5d7c1e4f8a02" },
			}),
			library.nightBus,
		],
		["this server's own id", (server) => own(server, library.staticLive), library.staticLive],
		[
			"its fields, when its own id has gone stale",
			(server) => ({ ...elsewhere.paperBoats, id: { [idSpace(server.url)]: "retagged-away" } }),
			library.paperBoats,
		],
	])("a song matches on %s", async (_, song, songId) => {
		const server = serve();

		const { result } = await write(passwordGrant(server.url), [
			{ name: "Mix", songs: [song(server)] },
		]);

		expect(result).toEqual({ playlists: [{ status: "written", playlist: 0, unmatched: [] }] });
		expect(held(server, "Mix").songIds).toEqual([songId]);
	});

	test("a song the library doesn't hold is unmatched, and the playlist is still written", async () => {
		const server = serve();

		const { result } = await write(passwordGrant(server.url), [
			{ name: "Mix", songs: [stranger, elsewhere.lowTide, stranger, elsewhere.glassHouses] },
		]);

		expect(result).toEqual({ playlists: [{ status: "written", playlist: 0, unmatched: [0, 2] }] });
		expect(held(server, "Mix").songIds).toEqual([library.lowTide, library.glassHouses]);
	});

	test("a repeated track is written once, with the repeats unmatched and one warning", async () => {
		const server = serve();
		const logs: LogEntry[] = [];

		const { result } = await write(
			passwordGrant(server.url),
			[
				{
					name: "Mix",
					songs: [
						elsewhere.lowTide,
						elsewhere.paperBoats,
						own(server, library.lowTide),
						elsewhere.lowTide,
					],
				},
			],
			{},
			logs,
		);

		expect(result).toEqual({ playlists: [{ status: "written", playlist: 0, unmatched: [2, 3] }] });
		expect(held(server, "Mix").songIds).toEqual([library.lowTide, library.paperBoats]);
		expect(logged(logs, "warn")).toEqual([expect.stringContaining("2 songs")]);
	});

	test("a playlist where nothing matched is skipped with a warning, and nothing is created", async () => {
		const server = serve();
		const logs: LogEntry[] = [];

		const { result } = await write(
			passwordGrant(server.url),
			[{ name: "Mix", songs: [stranger] }],
			{},
			logs,
		);

		expect(result).toEqual({
			playlists: [
				{ status: "skipped", playlist: 0, code: "no-matches", message: expect.any(String) },
			],
		});
		expect(writes(server)).toEqual([]);
		expect(logged(logs, "warn")).toHaveLength(1);
	});
});

/** This applet's links, as its file holds them; `undefined` when it has none. */
function links(appletId = "applet"): unknown {
	const file = join(configDir(), "playlist-links", `applet-${appletId}.json`);
	return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
}

/** The id of the playlist each write request named, in order: `null` for a request that created one. */
const writtenTo = (server: FakeSubsonic) =>
	writes(server).map((request) => parametersOf(request).get("playlistId"));

describe("which playlists can be written", () => {
	test.each<Flavour>(["navidrome", "gonic"])(
		"another user's playlist is never a target on %s, by its name or by its id",
		async (flavour) => {
			const server = serve({ flavour });
			const theirs = held(server, "Shared Mix");

			const { result } = await write(passwordGrant(server.url), [
				{ name: "Shared Mix", songs: [elsewhere.lowTide] },
				{ name: "Mine", id: { [idSpace(server.url)]: theirs.id }, songs: [elsewhere.lowTide] },
			]);

			expect(result.playlists.map((playlist) => playlist.status)).toEqual(["written", "written"]);
			expect(writtenTo(server)).not.toContain(theirs.id);
			expect(server.playlists().find((playlist) => playlist.id === theirs.id)).toEqual(theirs);
			expect(held(server, "Mine").songIds).toEqual([library.lowTide]);
		},
	);

	test("a smart playlist is never a target, by its name or by its id", async () => {
		const server = serve();
		const smart = held(server, "Recently Added");

		await write(passwordGrant(server.url), [
			{ name: "Recently Added", songs: [elsewhere.lowTide] },
			{ name: "Mine", id: { [idSpace(server.url)]: smart.id }, songs: [elsewhere.lowTide] },
		]);

		expect(writtenTo(server)).not.toContain(smart.id);
		expect(server.playlists().filter((playlist) => playlist.name === "Recently Added")).toEqual([
			smart,
			expect.objectContaining({ songIds: [library.lowTide] }),
		]);
	});

	test("with an API key the user's name is asked of tokenInfo once, and compared without regard to case", async () => {
		const server = serve({
			routes: [on("tokenInfo", () => ok({ tokenInfo: { username: fakeUsername.toUpperCase() } }))],
		});

		await write({ serverUrl: server.url, secret: fakeApiKey }, [
			{ name: "Morning", songs: [elsewhere.glassHouses] },
			{ name: "Shared Mix", songs: [elsewhere.glassHouses] },
		]);

		expect(endpoints(server.requests).filter((endpoint) => endpoint === "tokenInfo")).toHaveLength(
			1,
		);
		// The user's own playlist was appended to, and someone else's was left alone.
		expect(writtenTo(server)).toEqual([morningPlaylistId, null]);
	});

	test("with a username, tokenInfo is never asked", async () => {
		const server = serve();

		await write(passwordGrant(server.url), [{ name: "Morning", songs: [elsewhere.glassHouses] }]);

		expect(endpoints(server.requests)).not.toContain("tokenInfo");
	});

	test("when tokenInfo fails, readonly alone decides", async () => {
		const server = serve({ routes: [on("tokenInfo", () => new Response("", { status: 404 }))] });

		await write({ serverUrl: server.url, secret: fakeApiKey }, [
			{ name: "Morning", songs: [elsewhere.glassHouses] },
			{ name: "Shared Mix", songs: [elsewhere.glassHouses] },
		]);

		expect(writtenTo(server)).toEqual([morningPlaylistId, null]);
	});

	test("a key that tokenInfo refuses stops the run at once", async () => {
		const server = serve({ routes: [on("tokenInfo", () => failed(44))] });

		const run = write({ serverUrl: server.url, secret: fakeApiKey }, [
			{ name: "Morning", songs: [elsewhere.glassHouses] },
		]);

		await expect(run).rejects.toMatchObject({ code: "invalid-credentials" });
		expect(endpoints(signedIn(server.requests))).toEqual(["ping", "tokenInfo"]);
	});
});

describe("finding the target playlist", () => {
	test("a source playlist that carries this server's id is written to that playlist, whatever it is called", async () => {
		const server = serve();

		await write(passwordGrant(server.url), [
			{
				name: "Renamed elsewhere",
				id: { [idSpace(server.url)]: morningPlaylistId },
				songs: [elsewhere.glassHouses],
			},
		]);

		expect(writtenTo(server)).toEqual([morningPlaylistId]);
		expect(held(server, "Morning").songIds).toContain(library.glassHouses);
	});

	test("a first run finds the playlist by its exact name and links it, and later runs follow the link through a rename on both sides", async () => {
		const server = serve();
		const grant = passwordGrant(server.url);

		await write(grant, [
			{ name: " Morning ", id: { deezer: "908" }, songs: [elsewhere.glassHouses] },
		]);

		expect(writtenTo(server)).toEqual([morningPlaylistId]);
		expect(links()).toEqual({ deezer: { "908": morningPlaylistId } });

		server.renamePlaylist(morningPlaylistId, "Evening");
		await write(grant, [
			{ name: "AM", id: { deezer: "908" }, songs: [own(server, library.staticLive)] },
		]);

		expect(writtenTo(server)).toEqual([morningPlaylistId, morningPlaylistId]);
		expect(held(server, "Evening").songIds).toContain(library.staticLive);
	});

	test("the name is compared exactly, so a playlist differing in case gets its own", async () => {
		const server = serve();

		await write(passwordGrant(server.url), [{ name: "morning", songs: [elsewhere.glassHouses] }]);

		expect(writtenTo(server)).toEqual([null]);
		expect(held(server, "morning").songIds).toEqual([library.glassHouses]);
	});

	test("a link to a playlist that is gone is dropped, and the playlist is found by name again", async () => {
		const server = serve();
		const grant = passwordGrant(server.url);
		const source = { name: "New mix", id: { deezer: "a" }, songs: [elsewhere.lowTide] };
		await write(grant, [source]);
		server.removePlaylist(held(server, "New mix").id);
		const byHand = server.addPlaylist({ name: "New mix" });
		const logs: LogEntry[] = [];

		await write(grant, [source], {}, logs);

		expect(links()).toEqual({ deezer: { a: byHand } });
		expect(held(server, "New mix").songIds).toEqual([library.lowTide]);
		// One line for the dropped link and one for the write.
		expect(logged(logs, "info").filter((line) => line.includes('"New mix"'))).toHaveLength(2);
	});

	test("a link to a playlist that is no longer writable is dropped", async () => {
		const server = serve();
		const smart = held(server, "Recently Added");
		mkdirSync(join(configDir(), "playlist-links"));
		writeFileSync(
			join(configDir(), "playlist-links", "applet-applet.json"),
			JSON.stringify({ deezer: { a: smart.id } }),
		);

		await write(passwordGrant(server.url), [
			{ name: "New mix", id: { deezer: "a" }, songs: [elsewhere.lowTide] },
		]);

		expect(writtenTo(server)).toEqual([null]);
		expect(links()).toEqual({ deezer: { a: held(server, "New mix").id } });
	});

	test("two writable playlists with the source's name and no link are ambiguous, and nothing is written", async () => {
		const server = serve();
		const logs: LogEntry[] = [];

		const { result } = await write(
			passwordGrant(server.url),
			[{ name: "Twice", id: { deezer: "t" }, songs: [elsewhere.lowTide] }],
			{},
			logs,
		);

		expect(result).toEqual({
			playlists: [
				{ status: "skipped", playlist: 0, code: "ambiguous-playlist", message: expect.any(String) },
			],
		});
		expect(writes(server)).toEqual([]);
		expect(links()).toBeUndefined();
		expect(logged(logs, "warn")).toEqual([expect.stringContaining("2 ")]);
	});

	test("two unlinked source playlists with one name each get their own playlist, with one warning, and later runs follow both links", async () => {
		const server = serve();
		const grant = passwordGrant(server.url);
		const sources = [
			{ name: "Pair", id: { deezer: "a" }, songs: [elsewhere.lowTide] },
			{ name: "Pair", id: { deezer: "b" }, songs: [elsewhere.paperBoats] },
		];
		const logs: LogEntry[] = [];

		const first = await write(grant, sources, {}, logs);

		const [one, two, ...others] = server.playlists().filter((playlist) => playlist.name === "Pair");
		expect(others).toEqual([]);
		expect(one?.songIds).toEqual([library.lowTide]);
		expect(two?.songIds).toEqual([library.paperBoats]);
		expect(links()).toEqual({ deezer: { a: one?.id, b: two?.id } });
		expect(logged(logs, "warn")).toEqual([expect.stringContaining('"Pair"')]);

		const second = await write(grant, sources);

		const statuses = (run: typeof first) => run.result.playlists.map((playlist) => playlist.status);
		expect(statuses(first)).toEqual(["written", "written"]);
		expect(statuses(second)).toEqual(["written", "written"]);
		expect(server.playlists().filter((playlist) => playlist.name === "Pair")).toHaveLength(2);
	});

	test("a playlist linked to one source playlist is never taken by name for another", async () => {
		const server = serve();
		const grant = passwordGrant(server.url);
		await write(grant, [{ name: "Morning", id: { deezer: "a" }, songs: [elsewhere.lowTide] }]);

		await write(grant, [{ name: "Morning", id: { deezer: "b" }, songs: [elsewhere.glassHouses] }]);

		expect(writtenTo(server)).toEqual([null]);
		expect(server.playlists().filter((playlist) => playlist.name === "Morning")).toHaveLength(2);
	});

	test("a source playlist with no id is found by name every run, and never linked", async () => {
		const server = serve();
		const grant = passwordGrant(server.url);

		await write(grant, [{ name: "No id", songs: [elsewhere.lowTide] }]);
		await write(grant, [{ name: "No id", songs: [elsewhere.paperBoats] }]);

		expect(held(server, "No id").songIds).toEqual([library.lowTide, library.paperBoats]);
		expect(links()).toBeUndefined();
	});

	test("each applet keeps its own links, in one file with no temporary file left beside it", async () => {
		const server = serve();
		const source = { name: "Fresh", id: { deezer: "a" }, songs: [elsewhere.lowTide] };
		const run = (appletId: string) =>
			writeOutputs({ playlists: [source] }, {}, passwordGrant(server.url), {
				configDir: configDir(),
				appletId,
			});

		await run("first");
		await run("second");

		// The second applet has no link of its own yet, so it finds the first's playlist by name.
		const { id } = held(server, "Fresh");
		expect(links("first")).toEqual({ deezer: { a: id } });
		expect(links("second")).toEqual({ deezer: { a: id } });
		expect(readdirSync(join(configDir(), "playlist-links")).sort()).toEqual([
			"applet-first.json",
			"applet-second.json",
		]);
	});

	test("a links file that can't be read is started afresh, with a warning", async () => {
		const server = serve();
		mkdirSync(join(configDir(), "playlist-links"));
		writeFileSync(join(configDir(), "playlist-links", "applet-applet.json"), "{ not json");
		const logs: LogEntry[] = [];

		await write(
			passwordGrant(server.url),
			[{ name: "Morning", id: { deezer: "a" }, songs: [elsewhere.glassHouses] }],
			{},
			logs,
		);

		expect(links()).toEqual({ deezer: { a: morningPlaylistId } });
		expect(logged(logs, "warn")).toHaveLength(1);
	});
});

/** The song ids each write request carried, with its endpoint, in order. */
const sentSongIds = (server: FakeSubsonic) =>
	writes(server).map((request) => {
		const parameters = parametersOf(request);
		return [
			request.endpoint,
			[...parameters.getAll("songId"), ...parameters.getAll("songIdToAdd")],
		] as const;
	});

/** A playlist's summary line, by what it interpolates: the verb, the name, and matched, supplied and written. */
function summary(verb: string, name: string, [matched, supplied, written]: number[]) {
	return expect.stringMatching(
		new RegExp(
			`^${verb}\\b.*"${name}".*\\b${matched} of ${supplied} songs? matched, ${written} written`,
		),
	);
}

/** Adds `count` generated songs to the library, and answers them as songs carrying their ids. */
function generatedLibrary(server: FakeSubsonic, count: number): SongInput[] {
	return Array.from({ length: count }, (_, n) => {
		server.addSong(generatedSong(n));
		return own(server, generatedId(n));
	});
}

/** Answers each request to `endpoint` with the response at its turn; a gap, or none left, falls through. */
function inTurn(endpoint: string, responses: ((() => Response) | undefined)[]): Route {
	let turn = 0;
	return (request) => (request.endpoint === endpoint ? responses[turn++]?.() : undefined);
}

/** Answers the `nth` request to `endpoint` with `response`, counting from 1, and no other. */
function nth(count: number, endpoint: string, response: () => Response): Route {
	return inTurn(endpoint, [...Array<undefined>(count - 1), response]);
}

describe("writing a playlist", () => {
	test("a missing playlist is created with the source's name, then its comment is set, then it is read back once", async () => {
		const server = serve();
		const logs: LogEntry[] = [];

		const { result } = await write(
			passwordGrant(server.url),
			[
				{
					name: "New mix",
					description: "Made elsewhere",
					songs: [elsewhere.glassHouses, elsewhere.lowTide],
				},
			],
			{},
			logs,
		);

		expect(result).toEqual({ playlists: [{ status: "written", playlist: 0, unmatched: [] }] });
		const afterLibrary = endpoints(server.requests).slice(
			endpoints(server.requests).lastIndexOf("search3") + 1,
		);
		expect(afterLibrary).toEqual(["createPlaylist", "updatePlaylist", "getPlaylist"]);
		const [create, comment] = writes(server).map(parametersOf);
		expect(create?.get("name")).toBe("New mix");
		expect(create?.getAll("songId")).toEqual([library.glassHouses, library.lowTide]);
		expect(comment?.get("comment")).toBe("Made elsewhere");
		expect(comment?.getAll("songIdToAdd")).toEqual([]);
		expect(held(server, "New mix")).toMatchObject({
			comment: "Made elsewhere",
			songIds: [library.glassHouses, library.lowTide],
		});
		expect(logged(logs, "info")).toContainEqual(summary("Created", "New mix", [2, 2, 2]));
	});

	test("a source with no description sets no comment", async () => {
		const server = serve();

		await write(passwordGrant(server.url), [{ name: "New mix", songs: [elsewhere.lowTide] }]);

		expect(endpoints(writes(server))).toEqual(["createPlaylist"]);
	});

	test("a description is set only on create, so one edited on the server survives", async () => {
		const server = serve();

		await write(passwordGrant(server.url), [
			{ name: "Morning", description: "From the source", songs: [elsewhere.glassHouses] },
		]);

		expect(held(server, "Morning").comment).toBe("Songs for the first coffee");
	});

	test("append adds only the tracks the playlist doesn't hold, at its end, and sends no write when there are none", async () => {
		const server = serve();
		const grant = passwordGrant(server.url);
		const songs = [
			elsewhere.lowTide,
			elsewhere.glassHouses,
			elsewhere.paperBoats,
			own(server, library.staticLive),
		];
		const logs: LogEntry[] = [];

		await write(grant, [{ name: "Morning", songs }], {}, logs);

		expect(sentSongIds(server)).toEqual([
			["updatePlaylist", [library.glassHouses, library.staticLive]],
		]);
		expect(held(server, "Morning").songIds).toEqual([
			library.lowTide,
			library.nightBus,
			library.paperBoats,
			library.glassHouses,
			library.staticLive,
		]);
		expect(logged(logs, "info")).toContainEqual(summary("Appended", "Morning", [4, 4, 4]));

		const { result } = await write(grant, [{ name: "Morning", songs }]);

		expect(result).toEqual({ playlists: [{ status: "written", playlist: 0, unmatched: [] }] });
		expect(writes(server)).toHaveLength(1);
		// Read before and after the first run's write, and once by the second, which wrote nothing.
		expect(
			endpoints(server.requests).filter((endpoint) => endpoint === "getPlaylist"),
		).toHaveLength(3);
	});

	test.each<Flavour>(["navidrome", "gonic"])(
		"update leaves the playlist on %s holding exactly the matched tracks, each once, in source order, under its own name",
		async (flavour) => {
			const server = serve({ flavour });
			const logs: LogEntry[] = [];

			const { result } = await write(
				passwordGrant(server.url),
				[
					{
						name: "AM",
						id: { [idSpace(server.url)]: morningPlaylistId },
						songs: [elsewhere.glassHouses, elsewhere.lowTide, stranger, elsewhere.glassHouses],
					},
				],
				{ existing: "update" },
				logs,
			);

			expect(result).toEqual({
				playlists: [{ status: "written", playlist: 0, unmatched: [2, 3] }],
			});
			expect(held(server, "Morning").songIds).toEqual([library.glassHouses, library.lowTide]);
			const [replace, ...others] = writes(server).map(parametersOf);
			expect(others).toEqual([]);
			expect(replace?.get("playlistId")).toBe(morningPlaylistId);
			expect(replace?.getAll("songId")).toEqual([library.glassHouses, library.lowTide]);
			expect(logged(logs, "info")).toContainEqual(summary("Updated", "Morning", [3, 4, 2]));
			// Read back once, after the one write.
			expect(endpoints(server.requests).filter((endpoint) => endpoint === "getPlaylist")).toEqual([
				"getPlaylist",
			]);
		},
	);

	test.each<["append" | "update", string]>([
		["append", "updatePlaylist"],
		["update", "createPlaylist"],
	])(
		"without formPost, a 250-song %s goes in three GETs of 100 in order, the first by %s",
		async (existing, first) => {
			const server = serve({ formPost: false });
			const songs = generatedLibrary(server, 250);
			const target = server.addPlaylist({ name: "Long", songIds: [library.lowTide] });

			const { result } = await write(passwordGrant(server.url), [{ name: "Long", songs }], {
				existing,
			});

			expect(result).toEqual({ playlists: [{ status: "written", playlist: 0, unmatched: [] }] });
			const ids = songs.map((_, n) => generatedId(n));
			expect(sentSongIds(server)).toEqual([
				[first, ids.slice(0, batchSizes.get)],
				["updatePlaylist", ids.slice(batchSizes.get, 2 * batchSizes.get)],
				["updatePlaylist", ids.slice(2 * batchSizes.get)],
			]);
			expect(writtenTo(server)).toEqual([target, target, target]);
			expect(writes(server).map((request) => request.method)).toEqual(["GET", "GET", "GET"]);
			expect(held(server, "Long").songIds).toEqual(
				existing === "append" ? [library.lowTide, ...ids] : ids,
			);
		},
	);

	test("without formPost, a new 250-song playlist is created with the first 100 and the rest are added in order", async () => {
		const server = serve({ formPost: false });
		const songs = generatedLibrary(server, 250);

		await write(passwordGrant(server.url), [{ name: "Long", songs }]);

		const ids = songs.map((_, n) => generatedId(n));
		expect(sentSongIds(server)).toEqual([
			["createPlaylist", ids.slice(0, batchSizes.get)],
			["updatePlaylist", ids.slice(batchSizes.get, 2 * batchSizes.get)],
			["updatePlaylist", ids.slice(2 * batchSizes.get)],
		]);
		expect(held(server, "Long").songIds).toEqual(ids);
	});

	test("with formPost, song ids go 10,000 to a request in the form body", async () => {
		const server = serve();
		const songs = generatedLibrary(server, batchSizes.formPost + 1);

		const { result } = await write(passwordGrant(server.url), [{ name: "Vast", songs }]);

		expect(result).toEqual({ playlists: [{ status: "written", playlist: 0, unmatched: [] }] });
		expect(writes(server).map((request) => request.form.getAll("songId").length)).toEqual([
			batchSizes.formPost,
			0,
		]);
		expect(writes(server)[1]?.form.getAll("songIdToAdd")).toEqual([
			generatedId(batchSizes.formPost),
		]);
		expect(held(server, "Vast").songIds).toHaveLength(batchSizes.formPost + 1);
	});

	test("a failure on a later batch leaves a prefix and the playlist failed, and the next run completes it", async () => {
		const down = () => new Response("down", { status: 502 });
		const server = serve({ formPost: false, routes: [nth(2, "updatePlaylist", down)] });
		const songs = generatedLibrary(server, 250);
		const grant = passwordGrant(server.url);
		const playlists = [
			{ name: "Morning", songs },
			{ name: "Other", songs: [elsewhere.lowTide] },
		];

		const { result } = await write(grant, playlists, { existing: "update" });

		expect(result).toEqual({
			playlists: [
				{
					status: "failed",
					playlist: 0,
					code: "service-error",
					message: expect.stringContaining("502"),
				},
				{ status: "written", playlist: 1, unmatched: [] },
			],
		});
		const ids = songs.map((_, n) => generatedId(n));
		expect(held(server, "Morning").songIds).toEqual(ids.slice(0, 2 * batchSizes.get));

		const again = await write(grant, playlists, { existing: "update" });

		expect(again.result.playlists.map((playlist) => playlist.status)).toEqual([
			"written",
			"written",
		]);
		expect(held(server, "Morning").songIds).toEqual(ids);
	});

	test("a failed replace leaves the playlist as it was", async () => {
		const server = serve({ routes: [on("createPlaylist", () => failed(50))] });
		const before = held(server, "Morning");

		const { result } = await write(
			passwordGrant(server.url),
			[{ name: "Morning", songs: [elsewhere.glassHouses] }],
			{ existing: "update" },
		);

		expect(result.playlists).toEqual([expect.objectContaining({ status: "failed" })]);
		expect(held(server, "Morning")).toEqual(before);
	});

	test("a matched song the server didn't keep is unmatched, with a warning, and the playlist is still written", async () => {
		const server = serve({
			routes: [
				(request) => {
					// Deleted between the library read and the write, so the write names a song that is gone.
					if (request.endpoint === "createPlaylist") server.removeSong(library.paperBoats);
					return undefined;
				},
			],
		});
		const logs: LogEntry[] = [];

		const { result } = await write(
			passwordGrant(server.url),
			[{ name: "Mix", songs: [elsewhere.lowTide, elsewhere.paperBoats, stranger] }],
			{},
			logs,
		);

		expect(result).toEqual({ playlists: [{ status: "written", playlist: 0, unmatched: [1, 2] }] });
		expect(logged(logs, "warn")).toEqual([expect.stringContaining("1 matched song")]);
		expect(logged(logs, "info")).toContainEqual(summary("Created", "Mix", [2, 3, 1]));
	});

	test("a create that names no playlist is a service-error, and the playlist is failed", async () => {
		const server = serve({ routes: [on("createPlaylist", () => ok({}))] });

		const { result } = await write(passwordGrant(server.url), [
			{ name: "Mix", songs: [elsewhere.lowTide] },
		]);

		expect(result).toEqual({
			playlists: [
				{ status: "failed", playlist: 0, code: "service-error", message: expect.any(String) },
			],
		});
	});
});

describe("the result", () => {
	test("every playlist appears exactly once, whatever became of it", async () => {
		const server = serve();

		const { result } = await write(passwordGrant(server.url), [
			{ name: "Empty", songs: [] },
			{ name: "Strangers", songs: [stranger] },
			{ name: "Twice", songs: [elsewhere.lowTide] },
			{ name: "Morning", songs: [elsewhere.lowTide, stranger] },
		]);

		expect(result).toEqual({
			playlists: [
				{ status: "skipped", playlist: 0, code: "empty", message: expect.any(String) },
				{ status: "skipped", playlist: 1, code: "no-matches", message: expect.any(String) },
				{ status: "skipped", playlist: 2, code: "ambiguous-playlist", message: expect.any(String) },
				{ status: "written", playlist: 3, unmatched: [1] },
			],
		});
	});

	test("a Subsonic error on one playlist's write fails it, with the code, and the next is written", async () => {
		const server = serve({ routes: [nth(1, "createPlaylist", () => failed(50))] });
		const logs: LogEntry[] = [];

		const { result } = await write(
			passwordGrant(server.url),
			[
				{ name: "Refused", songs: [elsewhere.lowTide] },
				{ name: "Taken", songs: [elsewhere.lowTide] },
			],
			{},
			logs,
		);

		expect(result).toEqual({
			playlists: [
				{
					status: "failed",
					playlist: 0,
					code: "service-error",
					message: expect.stringContaining("error 50"),
				},
				{ status: "written", playlist: 1, unmatched: [] },
			],
		});
		expect(logged(logs, "error")).toHaveLength(1);
	});

	test.each([40, 44])("error %d partway throws, and nothing more is asked", async (code) => {
		const server = serve({ routes: [nth(2, "createPlaylist", () => failed(code))] });

		const run = write(passwordGrant(server.url), [
			{ name: "First", songs: [elsewhere.lowTide] },
			{ name: "Second", songs: [elsewhere.lowTide] },
			{ name: "Third", songs: [elsewhere.lowTide] },
		]);

		await expect(run).rejects.toMatchObject({ code: "invalid-credentials" });
		expect(endpoints(server.requests).at(-1)).toBe("createPlaylist");
		expect(endpoints(writes(server))).toEqual(["createPlaylist", "createPlaylist"]);
	});
});

describe("secrets", () => {
	test.each<[string, (url: string) => Grant]>([
		["a password", passwordGrant],
		["an API key", (serverUrl) => ({ serverUrl, secret: fakeApiKey })],
	])(
		"with %s, no log line or error holds the key, the password, a token or a salt",
		async (_, grantFor) => {
			const server = serve({
				routes: [
					inTurn("createPlaylist", [
						() => failed(50),
						() => new Response("down", { status: 500 }),
						undefined,
						() => failed(40),
					]),
				],
			});
			const logs: LogEntry[] = [];
			const song = [elsewhere.lowTide];

			const run = write(
				grantFor(server.url),
				[
					{ name: "Refused", songs: song },
					{ name: "Down", songs: song },
					{ name: "Morning", songs: [elsewhere.glassHouses, stranger] },
					{ name: "Kept", songs: song },
					{ name: "Thrown", songs: song },
				],
				{},
				logs,
			);

			const error = await run.catch((thrown: unknown) => thrown);
			expect(error).toMatchObject({ code: "invalid-credentials" });
			const texts = [(error as Error).message, ...logs.map((entry) => entry.message)];
			const secrets = [
				fakePassword,
				fakeApiKey,
				...server.requests
					.map(parametersOf)
					.flatMap((parameters) => [parameters.get("t"), parameters.get("s")]),
			].filter((secret) => secret != null);
			expect(logged(logs, "error")).toHaveLength(2);
			expect(texts.filter((text) => secrets.some((secret) => text.includes(secret)))).toEqual([]);
			expect(texts.filter((text) => /\?\S*=/.test(text))).toEqual([]);
		},
	);

	test("with formPost, no request URL of an output call carries a credential or a song id", async () => {
		const server = serve();

		await write(passwordGrant(server.url), [
			{ name: "Morning", songs: [elsewhere.glassHouses] },
			{ name: "New mix", description: "Made elsewhere", songs: [elsewhere.lowTide] },
		]);

		const requests = signedIn(server.requests);
		expect(new Set(endpoints(requests))).toEqual(
			new Set([
				"ping",
				"getPlaylists",
				"getScanStatus",
				"search3",
				"getPlaylist",
				"updatePlaylist",
				"createPlaylist",
			]),
		);
		expect(requests.map((request) => request.method)).toEqual(requests.map(() => "POST"));
		expect(requests.map((request) => request.url)).toEqual(
			requests.map((request) => `/rest/${request.endpoint}.view`),
		);
	});
});

// The one case no handler can reach, since a playlist with no matches is skipped before any write:
// the client itself refuses the request the two servers treat in opposite ways.
test("the client refuses to replace a playlist's songs with none, and sends nothing", async () => {
	const server = serve();
	const grant = grantFields.parse(passwordGrant(server.url));
	const client = await SubsonicClient.connect(grant, {
		debug() {},
		info() {},
		warn() {},
		error() {},
	});

	await expect(client.replacePlaylistSongs(morningPlaylistId, [])).rejects.toThrow();
	expect(writes(server)).toEqual([]);
});

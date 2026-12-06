import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	existsSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	createRunContext,
	type LogEntry,
	type OutputResult,
	type Plugin,
	RunPayload,
	type SongDictInput,
	type SongInput,
	toFormSchema,
} from "@ultrasonics/plugin-sdk";
import {
	type FakeSpotify,
	fakeToken,
	on,
	playlistIds,
	type RecordedRequest,
	type Route,
	rateLimited,
	removedTrackId,
	searchLimit,
	startFakeSpotify,
	times,
	urisPerWrite,
} from "../test/fake-spotify.ts";
import { createSpotifyPlugin } from "./index.ts";
import { rateLimit } from "./spotify-client.ts";

let fake: FakeSpotify | undefined;
/** The plugin's config directory; every run in one test shares it, as one install's runs do. */
let configDir: string;
beforeEach(() => {
	configDir = mkdtempSync(join(tmpdir(), "ultrasonics-spotify-test-"));
});
afterEach(async () => {
	await fake?.stop();
	fake = undefined;
	rmSync(configDir, { recursive: true, force: true });
});

function serve(...routes: Route[]): FakeSpotify {
	// A page of 50, as the output asks for, so a short playlist is one request.
	fake = startFakeSpotify(routes, 50);
	return fake;
}

interface Run {
	result: OutputResult;
	logs: LogEntry[];
}

interface RunOptions {
	appletId?: string;
	token?: string;
	sleep?: (ms: number) => Promise<void>;
	/** Collects the log lines here, so a run that throws still shows them. */
	logs?: LogEntry[];
}

/** Runs the `outputs` handler through the SDK harness, as the runner would. */
async function runOutput(
	server: FakeSpotify,
	songs: SongDictInput,
	instance: Record<string, unknown> = {},
	options: RunOptions = {},
): Promise<Run> {
	const plugin: Plugin = createSpotifyPlugin({
		apiBase: server.apiBase,
		...(options.sleep ? { sleep: options.sleep } : {}),
	});
	const logs = options.logs ?? [];
	const payload = RunPayload.parse({
		component: "outputs",
		appletId: options.appletId ?? "applet",
		runId: "run",
		deadlineMs: Date.now() + 60_000,
		configDir,
		persistent: {},
		instance: plugin.instanceSettings.outputs?.parse(instance),
		songs,
	});
	const context = createRunContext(
		payload,
		{
			credentials: async () => ({ accessToken: options.token ?? fakeToken }),
			log: (entry) => logs.push(entry),
		},
		{ declaresAuth: true },
	);
	const result = await plugin.run.outputs?.(context);
	if (result === undefined) throw new Error("spotify has no outputs handler");
	return { result, logs };
}

function playlist(name: string, songs: SongInput[]): SongDictInput {
	return { playlists: [{ name, songs }] };
}

/** Catalogue tracks, as songs that carry their own Spotify id. */
const ids = {
	strobe: "2CY92qejUrhyPUASawNVRr",
	one: "4uLU6hMCjMI75M1A2tKUQC",
	two: "5vMV7iNDkNJ86N2B3uLVRD",
	three: "6wNW8jOElOK97O3C4vMWSE",
};
const own = (id: string, title = "Carried"): SongInput => ({
	title,
	artists: ["Someone"],
	id: { spotify: id },
});
const uri = (id: string) => `spotify:track:${id}`;

/** `count` well-formed track ids, which the fake takes though its catalogue lacks them. */
const manyIds = (count: number) =>
	Array.from({ length: count }, (_, index) => `T${String(index).padStart(21, "0")}`);

const uriCount = (request: RecordedRequest) =>
	(request.body as { uris?: unknown[] } | undefined)?.uris?.length;

const lines = (logs: LogEntry[], level: LogEntry["level"]) =>
	logs.filter((entry) => entry.level === level).map((entry) => entry.message);

const writes = (server: FakeSpotify): RecordedRequest[] =>
	server.requests.filter((request) => request.method !== "GET");
const searches = (server: FakeSpotify): RecordedRequest[] =>
	server.requests.filter((request) => request.path === "/search");
/** What each search asked for, as Spotify reads it once decoded. */
const queries = (server: FakeSpotify) => searches(server).map((request) => request.query.get("q"));

test("the settings default to appending and private, and update carries a warning for the form", () => {
	const schema = createSpotifyPlugin({ apiBase: "http://unused.invalid" }).instanceSettings.outputs;
	expect(schema.parse({})).toEqual({ existing: "append", visibility: "private" });
	expect(toFormSchema(schema)).toMatchObject({
		ok: true,
		jsonSchema: { properties: { existing: { warning: expect.any(String) } } },
	});
});

describe("writing playlists", () => {
	test("creates a missing playlist, private, with the source's name and description, then adds its tracks in order", async () => {
		const server = serve();
		const { result } = await runOutput(server, {
			playlists: [
				{ name: "New mix", description: "Made elsewhere", songs: [own(ids.two), own(ids.one)] },
			],
		});

		expect(result).toEqual({ playlists: [{ status: "written", playlist: 0, unmatched: [] }] });
		const [created, ...others] = server.created();
		expect(others).toEqual([]);
		expect(created).toMatchObject({
			name: "New mix",
			public: false,
			description: "Made elsewhere",
		});
		expect(server.playlist(created?.id ?? "")).toEqual([ids.two, ids.one]);
		expect(writes(server).map((request) => [request.method, request.path, request.body])).toEqual([
			["POST", "/me/playlists", { name: "New mix", public: false, description: "Made elsewhere" }],
			["POST", `/playlists/${created?.id}/items`, { uris: [uri(ids.two), uri(ids.one)] }],
		]);
		expect(searches(server)).toEqual([]);
	});

	test("creates a public playlist when asked, and sends no description the source lacks", async () => {
		const server = serve();
		await runOutput(server, playlist("New mix", [own(ids.one)]), { visibility: "public" });

		expect(writes(server)[0]?.body).toEqual({ name: "New mix", public: true });
	});

	test("creates a playlist longer than one request may carry in several, in order", async () => {
		const server = serve();
		const many = manyIds(urisPerWrite + 1);
		const { result } = await runOutput(
			server,
			playlist(
				"Long",
				many.map((id) => own(id)),
			),
		);

		expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [] });
		const [created] = server.created();
		expect(writes(server).map((request) => request.path)).toEqual([
			"/me/playlists",
			`/playlists/${created?.id}/items`,
			`/playlists/${created?.id}/items`,
		]);
		expect(server.playlist(created?.id ?? "")).toEqual(many);
	});

	test("append adds only the tracks the playlist doesn't hold, in source order, at the end", async () => {
		const server = serve();
		// The fixture's Focus already holds Strobe.
		const before = server.playlist(playlistIds.focus);
		const { result } = await runOutput(
			server,
			playlist("Focus", [own(ids.two), own(ids.strobe), own(ids.one)]),
		);

		expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [] });
		expect(server.playlist(playlistIds.focus)).toEqual([...before, ids.two, ids.one]);
		expect(writes(server).map((request) => [request.method, request.path, request.body])).toEqual([
			["POST", `/playlists/${playlistIds.focus}/items`, { uris: [uri(ids.two), uri(ids.one)] }],
		]);
	});

	test("append reads every page of what the playlist holds, and sends nothing when it holds it all", async () => {
		// Two a page, so Focus's last track is on its third page.
		fake = startFakeSpotify([], 2);
		const [first, ...rest] = fake.playlist(playlistIds.focus);
		const last = rest.at(-1) ?? "";
		const { result } = await runOutput(fake, playlist("Focus", [own(last), own(first ?? "")]));

		expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [] });
		expect(writes(fake)).toEqual([]);
		const pages = fake.requests.filter((request) => request.path.endsWith("/items"));
		expect(pages.length).toBeGreaterThan(1);
		expect(pages[0]?.query.get("limit")).toBe("50");
	});

	test("update replaces what the playlist holds with the source's tracks, in order", async () => {
		const server = serve();
		const { result } = await runOutput(server, playlist("Focus", [own(ids.two), own(ids.one)]), {
			existing: "update",
		});

		expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [] });
		expect(server.playlist(playlistIds.focus)).toEqual([ids.two, ids.one]);
		expect(writes(server).map((request) => [request.method, request.path, request.body])).toEqual([
			["PUT", `/playlists/${playlistIds.focus}/items`, { uris: [uri(ids.two), uri(ids.one)] }],
		]);
	});

	test("update with 250 tracks replaces with the first hundred, then adds the rest in two requests", async () => {
		const server = serve();
		const many = manyIds(250);
		const { result } = await runOutput(
			server,
			playlist(
				"Focus",
				many.map((id) => own(id)),
			),
			{
				existing: "update",
			},
		);

		expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [] });
		expect(server.playlist(playlistIds.focus)).toEqual(many);
		expect(writes(server).map((request) => [request.method, uriCount(request)])).toEqual([
			["PUT", 100],
			["POST", 100],
			["POST", 50],
		]);
	});

	test("update that fails on a later add leaves a prefix of the source, and the playlist failed", async () => {
		let adds = 0;
		const server = serve((request) => {
			if (request.method !== "POST" || !request.path.endsWith("/items")) return undefined;
			adds += 1;
			return adds === 2 ? new Response("upstream", { status: 502 }) : undefined;
		});
		const many = manyIds(250);
		const { result } = await runOutput(
			server,
			playlist(
				"Focus",
				many.map((id) => own(id)),
			),
			{
				existing: "update",
			},
		);

		expect(result.playlists[0]).toEqual({
			status: "failed",
			playlist: 0,
			code: "service-error",
			message: expect.stringContaining("502"),
		});
		expect(server.playlist(playlistIds.focus)).toEqual(many.slice(0, 200));
	});

	test("update that fails on the replace leaves the playlist as it was", async () => {
		const server = serve(on(/\/items$/, () => new Response("upstream", { status: 500 }), "PUT"));
		const before = server.playlist(playlistIds.focus);
		const { result } = await runOutput(server, playlist("Focus", [own(ids.one)]), {
			existing: "update",
		});

		expect(result.playlists[0]).toMatchObject({ status: "failed", code: "service-error" });
		expect(server.playlist(playlistIds.focus)).toEqual(before);
	});
});

describe("finding the Spotify playlist to write to", () => {
	/** This applet's links, as its file holds them; `undefined` when it has none. */
	function links(appletId = "applet"): unknown {
		const file = join(configDir, "playlist-links", `applet-${appletId}.json`);
		return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
	}

	/** Two source playlists both called `name`, with their own ids, one song each. */
	const sameName = (name: string): SongDictInput => ({
		playlists: [
			{ name, id: { deezer: "a" }, songs: [own(ids.one)] },
			{ name, id: { deezer: "b" }, songs: [own(ids.two)] },
		],
	});

	test("a playlist carrying the id of one of the user's Spotify playlists is written to it, whatever its name", async () => {
		const server = serve();
		const { result } = await runOutput(server, {
			playlists: [
				{ name: "Renamed elsewhere", id: { spotify: playlistIds.gym }, songs: [own(ids.one)] },
			],
		});

		expect(result.playlists[0]?.status).toBe("written");
		expect(server.created()).toEqual([]);
		expect(server.playlist(playlistIds.gym)).toEqual([ids.one]);
	});

	test("a first run finds the playlist by name and links it, and a later run follows the link after a rename", async () => {
		const server = serve();
		await runOutput(server, {
			playlists: [{ name: " Gym ", id: { deezer: "908" }, songs: [own(ids.one)] }],
		});
		expect(links()).toEqual({ "deezer:908": playlistIds.gym });

		const { result } = await runOutput(server, {
			playlists: [{ name: "Legs", id: { deezer: "908" }, songs: [own(ids.two)] }],
		});
		expect(result.playlists[0]?.status).toBe("written");
		expect(server.created()).toEqual([]);
		expect(server.playlist(playlistIds.gym)).toEqual([ids.one, ids.two]);
	});

	test("the name must match exactly: another case is another playlist", async () => {
		const server = serve();
		await runOutput(server, playlist("gym", [own(ids.one)]));

		expect(server.created().map((created) => created.name)).toEqual(["gym"]);
		expect(server.playlist(playlistIds.gym)).toEqual([]);
	});

	test("a linked playlist deleted on Spotify is found by name again, and the link replaced", async () => {
		const server = serve();
		const source = { name: "Mix", id: { deezer: "a" }, songs: [own(ids.one)] };
		await runOutput(server, { playlists: [source] });
		const [gone] = server.created();
		server.deletePlaylist(gone?.id ?? "");

		await runOutput(server, { playlists: [{ ...source, name: "Gym" }] });
		expect(server.created()).toHaveLength(1);
		expect(server.playlist(playlistIds.gym)).toEqual([ids.one]);
		expect(links()).toEqual({ "deezer:a": playlistIds.gym });
	});

	test("a playlist the user only follows is never written to, by id or by name", async () => {
		const server = serve();
		const followed = "4DeFgHiJkLmNoPqRsTuVwX";
		const { result } = await runOutput(server, {
			playlists: [
				{ name: "Someone else's hits", id: { spotify: followed }, songs: [own(ids.one)] },
			],
		});

		expect(result.playlists[0]?.status).toBe("written");
		const [copy] = server.created();
		expect(copy?.name).toBe("Someone else's hits");
		expect(writes(server).map((request) => request.path)).toEqual([
			"/me/playlists",
			`/playlists/${copy?.id}/items`,
		]);
	});

	test("two unlinked source playlists sharing a name each get their own playlist and link, with one warning", async () => {
		const server = serve();
		const { result, logs } = await runOutput(server, sameName("Mix"));

		expect(result.playlists.map((entry) => entry.status)).toEqual(["written", "written"]);
		const [first, second, ...others] = server.created();
		expect(others).toEqual([]);
		expect(server.playlist(first?.id ?? "")).toEqual([ids.one]);
		expect(server.playlist(second?.id ?? "")).toEqual([ids.two]);
		expect(links()).toEqual({ "deezer:a": first?.id, "deezer:b": second?.id });
		expect(lines(logs, "warn")).toEqual([expect.stringContaining('"Mix"')]);
	});

	test("a later run follows both links, so the shared name is never ambiguous", async () => {
		const server = serve();
		await runOutput(server, sameName("Mix"));
		const [first, second] = server.created();
		// The other way round this time, so neither is taken by position or by name.
		const { result } = await runOutput(server, {
			playlists: [
				{ name: "Mix", id: { deezer: "b" }, songs: [own(ids.three)] },
				{ name: "Mix", id: { deezer: "a" }, songs: [own(ids.strobe)] },
			],
		});

		expect(result.playlists.map((entry) => entry.status)).toEqual(["written", "written"]);
		expect(server.created()).toHaveLength(2);
		expect(server.playlist(first?.id ?? "")).toEqual([ids.one, ids.strobe]);
		expect(server.playlist(second?.id ?? "")).toEqual([ids.two, ids.three]);
	});

	test("two of the user's playlists sharing a name, and no link, skip the source before anything is searched", async () => {
		const server = serve();
		await runOutput(server, sameName("Mix"), {}, { appletId: "another" });
		const requestsBefore = server.requests.length;
		const { result, logs } = await runOutput(
			server,
			playlist("Mix", [{ title: "One", artists: ["Band A"], isrc: "USAAA1000001" }]),
		);

		expect(result.playlists[0]).toMatchObject({ status: "skipped", code: "ambiguous-playlist" });
		expect(lines(logs, "warn")).toEqual([expect.stringContaining('"Mix"')]);
		const during = server.requests.slice(requestsBefore);
		expect(during.filter((request) => request.method !== "GET")).toEqual([]);
		expect(during.filter((request) => request.path === "/search")).toEqual([]);
	});

	test("a Spotify playlist linked to one source playlist is never taken by name for another", async () => {
		const server = serve();
		const linked = { name: "Mix", id: { deezer: "a" }, songs: [own(ids.one)] };
		await runOutput(server, { playlists: [linked] });
		// The unlinked one comes first, before the linked one has been followed this run.
		const { logs } = await runOutput(server, {
			playlists: [{ name: "Mix", id: { deezer: "b" }, songs: [own(ids.two)] }, linked],
		});

		const [first, second, ...others] = server.created();
		expect(others).toEqual([]);
		expect(server.playlist(first?.id ?? "")).toEqual([ids.one]);
		expect(server.playlist(second?.id ?? "")).toEqual([ids.two]);
		expect(lines(logs, "warn")).toEqual([expect.stringContaining('"Mix"')]);
	});

	test("a source playlist with no id is found by name on every run, and keeps no link", async () => {
		const server = serve();
		await runOutput(server, playlist("Mix", [own(ids.one)]));
		await runOutput(server, playlist("Mix", [own(ids.two)]));

		const [mix, ...others] = server.created();
		expect(others).toEqual([]);
		expect(server.playlist(mix?.id ?? "")).toEqual([ids.one, ids.two]);
		expect(readdirSync(configDir)).toEqual([]);
	});

	test("the link is kept under the ID space that sorts first", async () => {
		const server = serve();
		await runOutput(server, {
			playlists: [{ name: "Mix", id: { tidal: "t", deezer: "d" }, songs: [own(ids.one)] }],
		});

		expect(links()).toEqual({ "deezer:d": server.created()[0]?.id });
	});

	test("each applet keeps its own links, in one file with no temporary file left beside it", async () => {
		const server = serve();
		const source = { name: "Mix", id: { deezer: "a" }, songs: [own(ids.one)] };
		await runOutput(server, { playlists: [source] }, {}, { appletId: "first" });
		await runOutput(
			server,
			{ playlists: [{ ...source, name: "Renamed" }] },
			{},
			{ appletId: "second" },
		);

		const [first, second] = server.created();
		expect([first?.name, second?.name]).toEqual(["Mix", "Renamed"]);
		expect(links("first")).toEqual({ "deezer:a": first?.id });
		expect(links("second")).toEqual({ "deezer:a": second?.id });
		expect(readdirSync(join(configDir, "playlist-links")).sort()).toEqual([
			"applet-first.json",
			"applet-second.json",
		]);
	});

	test("a changed link is swapped in as a whole new file, never written into the old one", async () => {
		const server = serve();
		const file = join(configDir, "playlist-links", "applet-applet.json");
		await runOutput(server, {
			playlists: [{ name: "Gym", id: { deezer: "a" }, songs: [own(ids.one)] }],
		});
		const first = statSync(file).ino;
		await runOutput(server, {
			playlists: [{ name: "Focus", id: { deezer: "b" }, songs: [own(ids.one)] }],
		});

		expect(links()).toEqual({ "deezer:a": playlistIds.gym, "deezer:b": playlistIds.focus });
		expect(statSync(file).ino).not.toBe(first);
	});

	test("a link made before the run was stopped is kept", async () => {
		const server = serve(
			times(
				rateLimit.retriesPerRequest + 1,
				`/playlists/${playlistIds.gym}/items`,
				() => rateLimited(1),
				"POST",
			),
		);
		const outcome = runOutput(
			server,
			{
				playlists: [
					{ name: "Mix", id: { deezer: "a" }, songs: [own(ids.one)] },
					{ name: "Gym", id: { deezer: "b" }, songs: [own(ids.one)] },
				],
			},
			{},
			{ sleep: async () => {} },
		);

		await expect(outcome).rejects.toMatchObject({ code: "rate-limited" });
		expect(links()).toEqual({ "deezer:a": server.created()[0]?.id });
	});

	test("a links file that can't be read is started afresh, with a warning", async () => {
		const server = serve();
		const source = { name: "Mix", id: { deezer: "a" }, songs: [own(ids.one)] };
		await runOutput(server, { playlists: [source] });
		writeFileSync(join(configDir, "playlist-links", "applet-applet.json"), "{ not json");

		const { result, logs } = await runOutput(server, { playlists: [source] });
		expect(result.playlists[0]?.status).toBe("written");
		expect(lines(logs, "warn")).toHaveLength(1);
		// Found by name, so it went to the playlist made before, which is linked again.
		expect(server.created()).toHaveLength(1);
		expect(links()).toEqual({ "deezer:a": server.created()[0]?.id });
	});

	test("a write that failed outright links nothing", async () => {
		const server = serve(on(/\/items$/, () => new Response("upstream", { status: 500 }), "POST"));
		const { result } = await runOutput(server, {
			playlists: [{ name: "Gym", id: { deezer: "a" }, songs: [own(ids.one)] }],
		});

		expect(result.playlists[0]?.status).toBe("failed");
		expect(links()).toBeUndefined();
	});

	test("a playlist created before its tracks were refused is linked, so the next run completes it", async () => {
		const server = serve(
			times(1, /\/items$/, () => new Response("upstream", { status: 500 }), "POST"),
		);
		const source = { name: "Mix", id: { deezer: "a" }, songs: [own(ids.one)] };
		const first = await runOutput(server, { playlists: [source] });
		expect(first.result.playlists[0]?.status).toBe("failed");

		await runOutput(server, { playlists: [{ ...source, name: "Renamed" }] });
		const [mix, ...others] = server.created();
		expect(others).toEqual([]);
		expect(server.playlist(mix?.id ?? "")).toEqual([ids.one]);
	});
});

describe("matching", () => {
	const midnightCity = { single: "3aMidnightCitySingle01", album: "3bMidnightCityAlbum002" };
	const bowie = { heroes: "7HeroesRemaster2017abc", letsDance: "7LetsDanceRemaster2018" };

	test("a song with an ISRC and no Spotify id is searched for by its ISRC", async () => {
		const server = serve();
		const song = { title: "Uno", artists: ["A Band"], isrc: "USAAA1000001" };
		const { result } = await runOutput(server, playlist("Gym", [song]));

		expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [] });
		expect(server.playlist(playlistIds.gym)).toEqual([ids.one]);
		expect(searches(server).map((request) => Object.fromEntries(request.query))).toEqual([
			{ type: "track", limit: String(searchLimit), q: "isrc:USAAA1000001" },
		]);
	});

	test("a Spotify id that isn't a track id is not used, and the ISRC is", async () => {
		const server = serve();
		const song = {
			title: "One",
			artists: ["Band A"],
			isrc: "USAAA1000001",
			id: { spotify: "spotify:local:one" },
		};
		await runOutput(server, playlist("Gym", [song]));

		expect(server.playlist(playlistIds.gym)).toEqual([ids.one]);
	});

	test("the matcher chooses among an ISRC's tracks, not the search's order", async () => {
		const server = serve();
		// Both releases share the ISRC; the single comes first, and the song names the album.
		const song = {
			title: "Midnight City",
			artists: ["M83"],
			album: "Hurry Up, We're Dreaming",
			isrc: "GBAAA1100010",
		};
		await runOutput(server, playlist("Gym", [song]));

		expect(server.playlist(playlistIds.gym)).toEqual([midnightCity.album]);
	});

	test("the matcher may refuse every track an ISRC found, and the song is searched for no further", async () => {
		const server = serve();
		// A wrong ISRC: the track it names is minutes shorter than the song.
		const song = { title: "One", artists: ["Band A"], isrc: "USAAA1000001", durationMs: 900_000 };
		const { result } = await runOutput(server, playlist("Gym", [song, own(ids.two)]));

		expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [0] });
		expect(server.playlist(playlistIds.gym)).toEqual([ids.two]);
		expect(queries(server)).toEqual(["isrc:USAAA1000001"]);
	});

	test("a song with no ISRC is searched for by its title and first artist", async () => {
		const server = serve();
		const song = { title: "Two", artists: ["Band B", "A Guest"] };
		const { result } = await runOutput(server, playlist("Gym", [song]));

		expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [] });
		expect(server.playlist(playlistIds.gym)).toEqual([ids.two]);
		expect(queries(server)).toEqual(["track:Two artist:Band B"]);
	});

	test("a song whose ISRC finds nothing is then searched for by its title and artist", async () => {
		const server = serve();
		const song = { title: "Two", artists: ["Band B"], isrc: "USZZZ9900000" };
		await runOutput(server, playlist("Gym", [song]));

		expect(server.playlist(playlistIds.gym)).toEqual([ids.two]);
		expect(queries(server)).toEqual(["isrc:USZZZ9900000", "track:Two artist:Band B"]);
	});

	test("a title that finds nothing is searched for again, cut before its first bracket, dash or colon", async () => {
		const server = serve();
		const songs = [
			{ title: "Strobe (feat. A Guest)", artists: ["deadmau5"] },
			{ title: "One - 2011 Remaster", artists: ["Band A"] },
			{ title: "Three [Remastered]", artists: ["Band C"] },
			{ title: "Blade Runner: End Titles - Remastered", artists: ["Vangelis"] },
		];
		await runOutput(server, playlist("Gym", songs));

		expect(queries(server)).toEqual([
			"track:Strobe (feat. A Guest) artist:deadmau5",
			"track:Strobe artist:deadmau5",
			"track:One - 2011 Remaster artist:Band A",
			"track:One artist:Band A",
			"track:Three [Remastered] artist:Band C",
			"track:Three artist:Band C",
			"track:Blade Runner: End Titles - Remastered artist:Vangelis",
			"track:Blade Runner artist:Vangelis",
		]);
		expect(server.playlist(playlistIds.gym)).toEqual([
			ids.strobe,
			ids.one,
			ids.three,
			"7BladeRunnerEndTitles1",
		]);
	});

	test("a title and artist search Spotify rejects leaves that song unmatched, with no further search for it", async () => {
		const server = serve((request) =>
			request.query.get("q") === "track:One - Live artist:Band A"
				? Response.json({ error: { status: 400, message: "Bad search" } }, { status: 400 })
				: undefined,
		);
		const songs = [
			{ title: "One - Live", artists: ["Band A"] },
			{ title: "Two", artists: ["Band B"] },
		];
		const { result, logs } = await runOutput(server, playlist("Gym", songs));

		expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [0] });
		expect(queries(server)).toEqual(["track:One - Live artist:Band A", "track:Two artist:Band B"]);
		expect(lines(logs, "debug")).toEqual([expect.stringContaining("400")]);
	});

	test("a title with nothing to cut is searched for once", async () => {
		const server = serve();
		await runOutput(server, playlist("Gym", [{ title: "Not on Spotify", artists: ["Nobody"] }]));

		expect(queries(server)).toEqual(["track:Not on Spotify artist:Nobody"]);
	});

	test("no search is sent with a blank filter: a title cut to nothing, a title of quotes, a song with no artist", async () => {
		const server = serve();
		const songs = [
			{ title: "(Not) on Spotify", artists: ["Nobody"] },
			{ title: "“”", artists: ["Nobody"] },
			{ title: "Not on Spotify", artists: [] },
		];
		await runOutput(server, playlist("Gym", songs));

		expect(queries(server)).toEqual(["track:(Not) on Spotify artist:Nobody"]);
	});

	test("the matcher chooses among the tracks a title and artist found, not the search's order", async () => {
		const server = serve();
		// The single comes first in the search, and the song names the album.
		const song = { title: "Midnight City", artists: ["M83"], album: "Hurry Up, We're Dreaming" };
		await runOutput(server, playlist("Gym", [song]));

		expect(server.playlist(playlistIds.gym)).toEqual([midnightCity.album]);
	});

	test("curly quotes are stripped and a curly apostrophe made straight, so “Heroes” and Let’s Dance match (v1 #56)", async () => {
		const server = serve();
		const songs = ["“Heroes”", "Let’s Dance"].map((title) => ({ title, artists: ["David Bowie"] }));
		const { result } = await runOutput(server, playlist("Gym", songs));

		expect(queries(server)).toEqual([
			"track:Heroes artist:David Bowie",
			"track:Let's Dance artist:David Bowie",
		]);
		expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [] });
		expect(server.playlist(playlistIds.gym)).toEqual([bowie.heroes, bowie.letsDance]);
	});

	test("a straight quote never reaches Spotify, in a title or an artist, so an unbalanced one is no 400", async () => {
		const server = serve();
		// One quote to a search, which the fake answers 400.
		const songs = [
			{ title: '"Heroes', artists: ["David Bowie"] },
			{ title: "Let's Dance", artists: ['David "Bowie'] },
		];
		const { logs } = await runOutput(server, playlist("Gym", songs));

		expect(queries(server)).toEqual([
			"track:Heroes artist:David Bowie",
			"track:Let's Dance artist:David Bowie",
		]);
		expect(server.playlist(playlistIds.gym)).toEqual([bowie.heroes, bowie.letsDance]);
		expect(lines(logs, "debug")).toEqual([]);
	});

	test("a colon and letters outside ASCII reach Spotify intact inside the encoded query", async () => {
		const server = serve();
		const songs = [
			{ title: "Blade Runner: End Titles", artists: ["Vangelis"] },
			{ title: "Jóga", artists: ["Björk"] },
		];
		await runOutput(server, playlist("Gym", songs));

		expect(queries(server)).toEqual([
			"track:Blade Runner: End Titles artist:Vangelis",
			"track:Jóga artist:Björk",
		]);
		expect(searches(server).map((request) => request.url)).toEqual([
			expect.stringContaining("q=track%3ABlade+Runner%3A+End+Titles+artist%3AVangelis"),
			expect.stringContaining("q=track%3AJ%C3%B3ga+artist%3ABj%C3%B6rk"),
		]);
		expect(server.playlist(playlistIds.gym)).toEqual([
			"7BladeRunnerEndTitles1",
			"7JogaHomogenic19970001",
		]);
	});

	for (const status of [400, 503]) {
		test(`a search answered ${status} leaves only that song unmatched, with a debug line`, async () => {
			const server = serve((request) =>
				request.path === "/search" && request.query.get("q") === "isrc:USAAA1000001"
					? Response.json({ error: { status, message: "Bad search" } }, { status })
					: undefined,
			);
			const one = { title: "One", artists: ["Band A"], isrc: "USAAA1000001" };
			const two = { title: "Two", artists: ["Band B"], isrc: "USAAA1100002" };
			const { result, logs } = await runOutput(server, playlist("Gym", [one, two]));

			expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [0] });
			expect(server.playlist(playlistIds.gym)).toEqual([ids.two]);
			expect(lines(logs, "debug")).toEqual([expect.stringContaining(String(status))]);
		});
	}

	test("a song repeated in a playlist is written once, and the repeat is unmatched with a warning", async () => {
		const server = serve();
		const byIsrc = { title: "One", artists: ["Band A"], isrc: "USAAA1000001" };
		const { result, logs } = await runOutput(
			server,
			playlist("Gym", [own(ids.one), own(ids.two), byIsrc, own(ids.two)]),
		);

		expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [2, 3] });
		expect(server.playlist(playlistIds.gym)).toEqual([ids.one, ids.two]);
		expect(lines(logs, "warn")).toEqual([expect.stringContaining('"Gym"')]);
	});

	test("a track Spotify no longer knows fails its batch, which is retried one track at a time", async () => {
		const server = serve();
		const { result, logs } = await runOutput(
			server,
			playlist("Gym", [own(ids.one), own(removedTrackId), own(ids.two)]),
		);

		expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [1] });
		expect(server.playlist(playlistIds.gym)).toEqual([ids.one, ids.two]);
		expect(writes(server).map(uriCount)).toEqual([3, 1, 1, 1]);
		expect(lines(logs, "warn")).toEqual([expect.stringContaining('"Gym"')]);
	});
});

describe("update, when Spotify no longer knows a track", () => {
	test("replaces with the first track Spotify takes, adds the rest, and lists the refused one as unmatched", async () => {
		const server = serve();
		const { result, logs } = await runOutput(
			server,
			playlist("Focus", [own(removedTrackId), own(ids.one), own(ids.two)]),
			{ existing: "update" },
		);

		expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [0] });
		expect(server.playlist(playlistIds.focus)).toEqual([ids.one, ids.two]);
		expect(lines(logs, "warn")).toEqual([expect.stringContaining('"Focus"')]);
	});

	test("fails the playlist, leaving it as it was, when Spotify takes none of its tracks", async () => {
		const server = serve();
		const before = server.playlist(playlistIds.focus);
		const { result } = await runOutput(server, playlist("Focus", [own(removedTrackId)]), {
			existing: "update",
		});

		expect(result.playlists[0]).toEqual({
			status: "failed",
			playlist: 0,
			code: "service-error",
			message: expect.stringContaining("400"),
		});
		expect(server.playlist(playlistIds.focus)).toEqual(before);
	});
});

describe("results", () => {
	test("skips an empty playlist without a request for it", async () => {
		const server = serve();
		const { result } = await runOutput(server, playlist("Nothing yet", []));

		expect(result.playlists[0]).toMatchObject({ status: "skipped", code: "empty" });
		expect(writes(server)).toEqual([]);
	});

	test("skips a playlist where nothing matched, with a warning, and creates nothing", async () => {
		const server = serve();
		const { result, logs } = await runOutput(
			server,
			playlist("Strangers", [{ title: "Not on Spotify", artists: ["Nobody"] }]),
		);

		expect(result.playlists[0]).toMatchObject({ status: "skipped", code: "no-matches" });
		expect(writes(server)).toEqual([]);
		expect(lines(logs, "warn")).toEqual([expect.stringContaining('"Strangers"')]);
	});

	test("a refused write fails that playlist only, with the status, and the next is still written", async () => {
		const server = serve((request) =>
			request.method === "POST" && request.path === `/playlists/${playlistIds.focus}/items`
				? new Response("Internal Server Error", { status: 500 })
				: undefined,
		);
		const { result } = await runOutput(server, {
			playlists: [
				{ name: "Focus", songs: [own(ids.one)] },
				{ name: "Gym", songs: [own(ids.one)] },
			],
		});

		expect(result.playlists).toEqual([
			{
				status: "failed",
				playlist: 0,
				code: "service-error",
				message: expect.stringContaining("500"),
			},
			{ status: "written", playlist: 1, unmatched: [] },
		]);
		expect(server.playlist(playlistIds.gym)).toEqual([ids.one]);
	});

	test("lists the songs that didn't match by position", async () => {
		const server = serve();
		const nobody = { title: "Not on Spotify", artists: ["Nobody"] };
		const { result } = await runOutput(server, playlist("Gym", [nobody, own(ids.one), nobody]));

		expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [0, 2] });
	});
});

describe("errors", () => {
	const gym = playlist("Gym", [own(ids.one)]);
	const byIsrc = { title: "One", artists: ["Band A"], isrc: "USAAA1000001" };

	for (const [what, path, method] of [
		["a search", "/search", "GET"],
		["a write", /\/items$/, "POST"],
	] as const) {
		test(`a token refused on ${what} throws, rather than failing one playlist`, async () => {
			const server = serve(on(path, () => Response.json({}, { status: 401 }), method));
			await expect(runOutput(server, playlist("Gym", [byIsrc]))).rejects.toMatchObject({
				code: "invalid-credentials",
			});
		});
	}

	test("throws when Spotify can't be reached at all", async () => {
		const server = serve();
		await server.stop();
		await expect(runOutput(server, gym)).rejects.toMatchObject({ code: "unreachable" });
	});

	test("a 429 is waited out and the request retried, each wait logged at info", async () => {
		const waits: number[] = [];
		const server = serve(
			times(1, "/search", () => rateLimited(7)),
			times(2, /\/items$/, () => rateLimited(3), "POST"),
		);
		const { result, logs } = await runOutput(
			server,
			playlist("Gym", [byIsrc]),
			{},
			{ sleep: async (ms) => void waits.push(ms) },
		);

		expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [] });
		expect(waits).toEqual([7000, 3000, 3000]);
		const info = lines(logs, "info");
		expect(info.filter((line) => line.includes("GET /search"))).toHaveLength(1);
		expect(info.filter((line) => line.includes("POST /playlists/"))).toHaveLength(2);
	});

	test("an output may wait longer on rate limits than an input, and past its allowance it throws unwaited", async () => {
		const longerThanAnInput = rateLimit.totalWaitMs / 1000 + 60;
		const rest = rateLimit.outputTotalWaitMs / 1000 - longerThanAnInput;
		const waits: number[] = [];
		const server = serve(
			times(1, "/me", () => rateLimited(longerThanAnInput)),
			times(1, "/me/playlists", () => rateLimited(rest)),
			times(1, /\/items$/, () => rateLimited(1), "POST"),
		);
		const outcome = runOutput(server, gym, {}, { sleep: async (ms) => void waits.push(ms) });

		await expect(outcome).rejects.toMatchObject({ code: "rate-limited", status: 429 });
		expect(waits).toEqual([longerThanAnInput * 1000, rest * 1000]);
	});

	test("a 429 past the retries allowed for one request stops the run at that playlist", async () => {
		const server = serve(
			times(rateLimit.retriesPerRequest + 1, /\/items$/, () => rateLimited(1), "POST"),
		);
		const logs: LogEntry[] = [];
		const outcome = runOutput(
			server,
			{
				playlists: [
					{ name: "Gym", songs: [own(ids.one)] },
					{ name: "Focus", songs: [own(ids.one)] },
				],
			},
			{},
			{ sleep: async () => {}, logs },
		);

		await expect(outcome).rejects.toMatchObject({ code: "rate-limited" });
		expect(lines(logs, "error")).toEqual([expect.stringContaining('"Gym"')]);
		expect(server.playlist(playlistIds.focus)).not.toContain(ids.one);
	});

	test("no request, log line, result or error carries the token", async () => {
		const server = serve(
			on(`/playlists/${playlistIds.focus}/items`, () => new Response("", { status: 500 }), "POST"),
		);
		const { result, logs } = await runOutput(server, {
			playlists: [
				{ name: "New mix", description: "Made elsewhere", songs: [own(ids.one), byIsrc] },
				{ name: "Focus", songs: [own(ids.two)] },
			],
		});
		const refused = await runOutput(server, gym, {}, { token: "BQstale-token" }).catch(
			(error: unknown) => error,
		);

		expect(result.playlists.map((entry) => entry.status)).toEqual(["written", "failed"]);
		expect(refused).toBeInstanceOf(Error);
		const seen = JSON.stringify([
			server.requests.map((request) => [request.url, request.body]),
			logs,
			result,
			String(refused),
		]);
		expect(seen).not.toContain(fakeToken);
		expect(seen).not.toContain("BQstale-token");
	});
});

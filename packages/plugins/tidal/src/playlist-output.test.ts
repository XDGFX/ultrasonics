import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	existsSync,
	mkdirSync,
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
	outputResultIssues,
	type Plugin,
	RunPayload,
	type SongDictInput,
	type SongInput,
	StrictSongDict,
	toFormSchema,
} from "@ultrasonics/plugin-sdk";
import {
	errorResponse,
	type FakeTidal,
	type FakeTidalOptions,
	fakeCountry,
	fakeToken,
	isrcsPerRequest,
	itemsPerWrite,
	on,
	playlistIds,
	type RecordedRequest,
	rateLimited,
	startFakeTidal,
	times,
	unavailableTrackId,
} from "../test/fake-tidal.ts";
import { createTidalPlugin } from "./index.ts";
import { searchQueryLength } from "./search-query.ts";
import { rateLimit } from "./tidal-client.ts";
import { isrcLookupRefused } from "./track-match.ts";

let fake: FakeTidal | undefined;
/** The plugin's config directory; every run in one test shares it, as one install's runs do. */
let configDir: string;
beforeEach(() => {
	configDir = mkdtempSync(join(tmpdir(), "ultrasonics-tidal-test-"));
});
afterEach(async () => {
	await fake?.stop();
	fake = undefined;
	rmSync(configDir, { recursive: true, force: true });
});

function serve(options: FakeTidalOptions = {}): FakeTidal {
	fake = startFakeTidal(options);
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
	server: FakeTidal,
	songs: SongDictInput,
	instance: Record<string, unknown> = {},
	options: RunOptions = {},
): Promise<Run> {
	const plugin: Plugin = createTidalPlugin({
		apiBase: server.apiBase,
		sleep: options.sleep ?? (async () => {}),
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
	if (result === undefined) throw new Error("tidal has no outputs handler");
	return { result, logs };
}

/** Catalogue tracks in the fixtures, by id, with their ISRCs. */
const tracks = {
	midnightCity: { id: "3001", isrc: "FRZ111100010", title: "Midnight City", artist: "M83" },
	getLucky: { id: "3002", isrc: "USQX91300108", title: "Get Lucky", artist: "Daft Punk" },
	heroes: { id: "3003", isrc: "USJT11700001", title: '"Heroes"', artist: "David Bowie" },
	dreams: { id: "3004", isrc: "USWB17700045", title: "Dreams (Live)", artist: "Fleetwood Mac" },
	letsDance: { id: "3008", isrc: "USJT18300012", title: "Let's Dance", artist: "David Bowie" },
	starWars: {
		id: "3009",
		isrc: "USSM17700321",
		title: "Star Wars: Main Title",
		artist: "John Williams",
	},
	hoppipolla: { id: "3010", isrc: "GBAAA0500123", title: "Hoppípolla", artist: "Sigur Rós" },
} as const;
type Track = (typeof tracks)[keyof typeof tracks];

/** A song carrying its own Tidal id. */
const own = (id: string, title = "Carried"): SongInput => ({
	title,
	artists: ["Someone"],
	id: { tidal: id },
});
/** A song from another service that carries the track's ISRC and nothing of Tidal's. */
const byIsrc = (track: Track): SongInput => ({
	title: track.title,
	artists: [track.artist],
	isrc: track.isrc,
	id: { deezer: `d${track.id}` },
});

/** A song neither the ISRC lookup nor search finds. */
const notOnTidal: SongInput = { title: "Not On Tidal", artists: ["Nobody"], isrc: "GBZZZ9999999" };

function playlist(
	name: string,
	songs: SongInput[],
	extra: Partial<SongDictInput["playlists"][number]> = {},
): SongDictInput {
	return { playlists: [{ name, songs, ...extra }] };
}

/** `count` distinct track ids, which the fake adds though its catalogue lacks them. */
const manyIds = (count: number) => Array.from({ length: count }, (_, index) => `9${index}`);

const lines = (logs: LogEntry[], level: LogEntry["level"]) =>
	logs.filter((entry) => entry.level === level).map((entry) => entry.message);

const writes = (server: FakeTidal): RecordedRequest[] =>
	server.requests.filter((request) => request.method !== "GET");
const itemsRead = (server: FakeTidal, id: string): RecordedRequest[] =>
	server.requests.filter(
		(request) =>
			request.method === "GET" && request.path === `/playlists/${id}/relationships/items`,
	);
const lookups = (server: FakeTidal): RecordedRequest[] =>
	server.requests.filter((request) => request.path === "/tracks");
const searches = (server: FakeTidal): RecordedRequest[] =>
	server.requests.filter((request) => request.path.startsWith("/searchResults"));
const searchedFor = (request: RecordedRequest) => request.query.get("filter[query]") ?? "";
/** The track ids a playlist holds, in order. */
const held = (server: FakeTidal, id: string) => server.items(id)?.map((item) => item.id);
/** What an add or remove request carried, as `type:id`, or `itemId`s for a remove. */
const sent = (request: RecordedRequest | undefined) =>
	(
		request?.body as
			| { data?: { id: string; type: string; meta?: { itemId?: string } }[] }
			| undefined
	)?.data ?? [];

test("the settings default to appending and unlisted, with a warning on update and on visibility", () => {
	const schema = createTidalPlugin({ apiBase: "http://unused.invalid" }).instanceSettings.outputs;
	expect(schema?.parse({})).toEqual({ existing: "append", visibility: "unlisted" });
	expect(schema?.safeParse({ visibility: "public" }).success).toBe(true);
	expect(schema?.safeParse({ visibility: "private" }).success).toBe(false);
	expect(toFormSchema(schema)).toMatchObject({
		ok: true,
		jsonSchema: {
			properties: {
				existing: { warning: expect.any(String) },
				visibility: { warning: expect.any(String) },
			},
		},
	});
});

describe("writing playlists", () => {
	test("creates a missing playlist, unlisted, with the source's name and description, and adds its tracks in order", async () => {
		const server = serve();
		const { result } = await runOutput(
			server,
			playlist("New mix", [own(tracks.getLucky.id), own(tracks.midnightCity.id)], {
				description: "Made elsewhere",
			}),
		);

		expect(result).toEqual({ playlists: [{ status: "written", playlist: 0, unmatched: [] }] });
		const [created] = server.created();
		expect(created).toEqual({
			id: expect.any(String),
			name: "New mix",
			description: "Made elsewhere",
			accessType: "UNLISTED",
		});
		expect(held(server, created?.id ?? "")).toEqual([tracks.getLucky.id, tracks.midnightCity.id]);
		expect(lookups(server)).toEqual([]);
	});

	test("creates a public playlist when asked, and sends no description the source lacks", async () => {
		const server = serve();
		await runOutput(server, playlist("New mix", [own(tracks.getLucky.id)]), {
			visibility: "public",
		});

		expect(server.created()).toEqual([
			{ id: expect.any(String), name: "New mix", accessType: "PUBLIC" },
		]);
	});

	test("cuts a name to 250 characters and a description to 500, counting each emoji as one", async () => {
		const server = serve();
		const name = `${"n".repeat(249)}🎧🎧`;
		const description = `${"d".repeat(499)}🎧🎧`;
		const { result } = await runOutput(
			server,
			playlist(name, [own(tracks.getLucky.id)], { description }),
		);

		expect(result.playlists[0]?.status).toBe("written");
		expect(server.created()[0]).toMatchObject({
			name: `${"n".repeat(249)}🎧`,
			description: `${"d".repeat(499)}🎧`,
		});
	});

	test("adds and removes carry the JSON:API content type, and each write a fresh idempotency key", async () => {
		const server = serve();
		await runOutput(server, playlist("New mix", [own(tracks.getLucky.id)]));
		await runOutput(server, playlist("New mix", [own(tracks.midnightCity.id)]), {
			existing: "update",
		});

		const sentWrites = writes(server);
		expect(sentWrites.map((request) => request.method)).toEqual(["POST", "POST", "POST", "DELETE"]);
		for (const request of sentWrites) {
			expect(request.headers.get("Content-Type")).toBe("application/vnd.api+json");
		}
		const keys = sentWrites.map((request) => request.headers.get("Idempotency-Key"));
		expect(keys.every((key) => key !== null && key.length > 0)).toBe(true);
		expect(new Set(keys).size).toBe(keys.length);
	});

	test(`a playlist longer than one request may carry goes in batches of ${itemsPerWrite}, in order`, async () => {
		const server = serve();
		const trackIds = manyIds(120);
		const { result } = await runOutput(
			server,
			playlist(
				"Long",
				trackIds.map((id) => own(id)),
			),
		);

		expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [] });
		const adds = writes(server).filter((request) => request.path.endsWith("/items"));
		expect(adds.map((request) => sent(request).length)).toEqual([
			itemsPerWrite,
			itemsPerWrite,
			trackIds.length - 2 * itemsPerWrite,
		]);
		expect(held(server, server.created()[0]?.id ?? "")).toEqual(trackIds);
	});

	test("append lets Tidal skip what the playlist holds, and never reads its items", async () => {
		const server = serve();
		const { result } = await runOutput(
			server,
			playlist("Road Trip", [own(tracks.midnightCity.id), own(tracks.heroes.id)]),
		);

		expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [] });
		expect(itemsRead(server, playlistIds.roadTrip)).toEqual([]);
		const [add] = writes(server);
		expect(add?.body).toMatchObject({ meta: { onDuplicates: "SKIP" } });
		expect(held(server, playlistIds.roadTrip)).toEqual([
			tracks.getLucky.id,
			tracks.midnightCity.id,
			tracks.heroes.id,
		]);
	});

	describe("update", () => {
		/** Road Trip holds Get Lucky, then Midnight City. */
		const roadTrip = (...ids: string[]) =>
			playlist(
				"Road Trip",
				ids.map((id) => own(id)),
			);

		test("leaves an unchanged playlist alone, with no write", async () => {
			const server = serve();
			const { result } = await runOutput(
				server,
				roadTrip(tracks.getLucky.id, tracks.midnightCity.id),
				{ existing: "update" },
			);

			expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [] });
			expect(writes(server)).toEqual([]);
		});

		test("after the source grew at the end, adds only the new tracks", async () => {
			const server = serve();
			await runOutput(
				server,
				roadTrip(tracks.getLucky.id, tracks.midnightCity.id, tracks.heroes.id),
				{ existing: "update" },
			);

			const sentWrites = writes(server);
			expect(sentWrites.map((request) => request.method)).toEqual(["POST"]);
			expect(sent(sentWrites[0]).map((item) => item.id)).toEqual([tracks.heroes.id]);
			expect(sentWrites[0]?.body).toMatchObject({ meta: { onDuplicates: "ADD" } });
			expect(held(server, playlistIds.roadTrip)).toEqual([
				tracks.getLucky.id,
				tracks.midnightCity.id,
				tracks.heroes.id,
			]);
		});

		test("after a reorder, adds the source after the common prefix, then removes the old tail by item id", async () => {
			const server = serve();
			await runOutput(server, roadTrip(tracks.midnightCity.id, tracks.getLucky.id), {
				existing: "update",
			});

			const [add, remove] = writes(server);
			expect([add?.method, remove?.method]).toEqual(["POST", "DELETE"]);
			expect(sent(add).map((item) => item.id)).toEqual([
				tracks.midnightCity.id,
				tracks.getLucky.id,
			]);
			expect(sent(remove)).toEqual([
				{ type: "tracks", id: tracks.getLucky.id, meta: { itemId: "r-01" } },
				{ type: "tracks", id: tracks.midnightCity.id, meta: { itemId: "r-02" } },
			]);
			expect(held(server, playlistIds.roadTrip)).toEqual([
				tracks.midnightCity.id,
				tracks.getLucky.id,
			]);
		});

		test("a removal Tidal answers with no body is taken", async () => {
			const server = serve({
				routes: [
					on(
						`/playlists/${playlistIds.roadTrip}/relationships/items`,
						() => new Response(null, { status: 204 }),
						"DELETE",
					),
				],
			});
			const { result } = await runOutput(server, roadTrip(tracks.midnightCity.id), {
				existing: "update",
			});

			expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [] });
		});

		test("reads the playlist's identifiers only, every page of them", async () => {
			const server = serve({ pageSize: 1 });
			await runOutput(server, roadTrip(tracks.heroes.id), { existing: "update" });

			const reads = itemsRead(server, playlistIds.roadTrip);
			expect(reads).toHaveLength(2);
			expect(reads.map((request) => request.query.get("include"))).toEqual([null, null]);
			expect(held(server, playlistIds.roadTrip)).toEqual([tracks.heroes.id]);
		});

		test("removes a video and a repeated track after the prefix too", async () => {
			const server = serve();
			// Focus holds 3001, 3002, a video, 3003, an unavailable 3999, 3005, 3004 and 3006.
			await runOutput(
				server,
				playlist("Focus", [own(tracks.midnightCity.id), own(tracks.dreams.id)]),
				{ existing: "update" },
			);

			expect(server.items(playlistIds.focus)).toEqual([
				{ id: tracks.midnightCity.id, type: "tracks", itemId: "f-01" },
				{ id: tracks.dreams.id, type: "tracks", itemId: expect.stringMatching(/^added-/) },
			]);
		});

		test("a failed add leaves every item the playlist had, and the playlist failed", async () => {
			const server = serve({
				routes: [
					on(
						`/playlists/${playlistIds.roadTrip}/relationships/items`,
						() => errorResponse(500, "INTERNAL", "Something broke"),
						"POST",
					),
				],
			});
			const { result } = await runOutput(server, roadTrip(tracks.heroes.id, tracks.getLucky.id), {
				existing: "update",
			});

			expect(result.playlists[0]).toMatchObject({ status: "failed", code: "service-error" });
			expect(writes(server).map((request) => request.method)).toEqual(["POST"]);
			expect(held(server, playlistIds.roadTrip)).toEqual([
				tracks.getLucky.id,
				tracks.midnightCity.id,
			]);
		});

		test("a failed second add removes nothing, so the playlist holds what it had and the first batch", async () => {
			let adds = 0;
			const server = serve({
				routes: [
					(request) => {
						if (request.method !== "POST" || !request.path.endsWith("/items")) return undefined;
						adds += 1;
						return adds === 2 ? errorResponse(503, "UNAVAILABLE", "Try later") : undefined;
					},
				],
			});
			const trackIds = manyIds(60);
			const { result } = await runOutput(server, roadTrip(...trackIds), { existing: "update" });

			expect(result.playlists[0]).toMatchObject({ status: "failed", code: "service-error" });
			expect(writes(server).map((request) => request.method)).toEqual(["POST", "POST"]);
			expect(held(server, playlistIds.roadTrip)).toEqual([
				tracks.getLucky.id,
				tracks.midnightCity.id,
				...trackIds.slice(0, itemsPerWrite),
			]);
		});

		test("never empties the playlist when Tidal takes none of the source's tracks", async () => {
			const server = serve();
			const { result } = await runOutput(server, roadTrip(unavailableTrackId), {
				existing: "update",
			});

			expect(result.playlists[0]).toMatchObject({ status: "failed", code: "service-error" });
			expect(writes(server).map((request) => request.method)).toEqual(["POST"]);
			expect(held(server, playlistIds.roadTrip)).toEqual([
				tracks.getLucky.id,
				tracks.midnightCity.id,
			]);
		});
	});

	test("a NOT_FOUND track is unmatched with a warning, and the playlist still written", async () => {
		const server = serve();
		const { result, logs } = await runOutput(
			server,
			playlist("New mix", [
				own(tracks.getLucky.id),
				own(unavailableTrackId),
				own(tracks.heroes.id),
			]),
		);

		expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [1] });
		expect(lines(logs, "warn")).toEqual([expect.stringContaining('"New mix"')]);
		expect(held(server, server.created()[0]?.id ?? "")).toEqual([
			tracks.getLucky.id,
			tracks.heroes.id,
		]);
	});

	for (const status of [400, 422]) {
		test(`an add answered ${status} is retried one track at a time, and each refused track is unmatched`, async () => {
			const refusedId = "8888";
			const server = serve({
				routes: [
					(request) => {
						if (request.method !== "POST" || !request.path.endsWith("/items")) return undefined;
						return sent(request).some((item) => item.id === refusedId)
							? errorResponse(status, "INVALID_REQUEST", "Bad item")
							: undefined;
					},
				],
			});
			const { result, logs } = await runOutput(
				server,
				playlist("New mix", [own(tracks.getLucky.id), own(refusedId), own(tracks.heroes.id)]),
			);

			expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [1] });
			expect(lines(logs, "warn")).toEqual([expect.stringContaining('"New mix"')]);
			const adds = writes(server).filter((request) => request.path.endsWith("/items"));
			expect(adds.map((request) => sent(request).length)).toEqual([3, 1, 1, 1]);
			expect(held(server, server.created()[0]?.id ?? "")).toEqual([
				tracks.getLucky.id,
				tracks.heroes.id,
			]);
		});
	}
});

describe("finding the Tidal playlist to write to", () => {
	/** This applet's links, as its file holds them; `undefined` when it has none. */
	function links(appletId = "applet"): unknown {
		const file = join(configDir, "playlist-links", `applet-${appletId}.json`);
		return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
	}

	test("a playlist carrying the id of one of the user's Tidal playlists is written to it, whatever its name", async () => {
		const server = serve();
		const { result } = await runOutput(server, {
			playlists: [
				{
					name: "Renamed elsewhere",
					id: { tidal: playlistIds.gym },
					songs: [own(tracks.midnightCity.id)],
				},
			],
		});

		expect(result.playlists[0]?.status).toBe("written");
		expect(server.created()).toEqual([]);
		expect(held(server, playlistIds.gym)).toEqual([tracks.heroes.id, tracks.midnightCity.id]);
	});

	test("a collaborative playlist is a target too", async () => {
		const server = serve();
		await runOutput(server, playlist(" Shared Mix ", [own(tracks.midnightCity.id)]));

		expect(server.created()).toEqual([]);
		expect(held(server, playlistIds.sharedMix)).toEqual([tracks.dreams.id, tracks.midnightCity.id]);
	});

	test("a playlist the user can only read is never written to, by id or by name", async () => {
		const server = serve();
		await runOutput(server, {
			playlists: [
				{
					name: "Someone Else's Picks",
					id: { tidal: playlistIds.someoneElses },
					songs: [own(tracks.heroes.id)],
				},
			],
		});

		expect(held(server, playlistIds.someoneElses)).toEqual([tracks.midnightCity.id]);
		expect(server.created().map((created) => created.name)).toEqual(["Someone Else's Picks"]);
	});

	test("a first run finds the playlist by name and links it, and a later run follows the link after a rename", async () => {
		const server = serve();
		await runOutput(server, {
			playlists: [{ name: " Gym ", id: { deezer: "908" }, songs: [own(tracks.midnightCity.id)] }],
		});
		expect(links()).toEqual({ deezer: { "908": playlistIds.gym } });

		const { result } = await runOutput(server, {
			playlists: [{ name: "Legs", id: { deezer: "908" }, songs: [own(tracks.getLucky.id)] }],
		});

		expect(result.playlists[0]?.status).toBe("written");
		expect(server.created()).toEqual([]);
		expect(held(server, playlistIds.gym)).toEqual([
			tracks.heroes.id,
			tracks.midnightCity.id,
			tracks.getLucky.id,
		]);
	});

	test("the name must match exactly: another case is another playlist", async () => {
		const server = serve();
		await runOutput(server, playlist("gym", [own(tracks.midnightCity.id)]));

		expect(server.created().map((created) => created.name)).toEqual(["gym"]);
		expect(held(server, playlistIds.gym)).toEqual([tracks.heroes.id]);
	});

	test("a linked playlist that is gone is found by name again, and the link replaced", async () => {
		const server = serve();
		mkdirSync(join(configDir, "playlist-links"), { recursive: true });
		writeFileSync(
			join(configDir, "playlist-links", "applet-applet.json"),
			JSON.stringify({ deezer: { "908": "deleted-playlist" } }),
		);
		await runOutput(server, {
			playlists: [{ name: "Gym", id: { deezer: "908" }, songs: [own(tracks.midnightCity.id)] }],
		});

		expect(held(server, playlistIds.gym)).toEqual([tracks.heroes.id, tracks.midnightCity.id]);
		expect(links()).toEqual({ deezer: { "908": playlistIds.gym } });
	});

	test("a link to a playlist that is gone is dropped, even when nothing is then written", async () => {
		const server = serve();
		mkdirSync(join(configDir, "playlist-links"), { recursive: true });
		writeFileSync(
			join(configDir, "playlist-links", "applet-applet.json"),
			JSON.stringify({ deezer: { "908": "deleted-playlist", "909": playlistIds.gym } }),
		);
		await runOutput(server, {
			playlists: [{ name: "Elsewhere", id: { deezer: "908" }, songs: [notOnTidal] }],
		});

		expect(links()).toEqual({ deezer: { "909": playlistIds.gym } });
	});

	test("two of the user's playlists sharing a name, and no link, skip the source playlist", async () => {
		const server = serve();
		// Another applet's two linked sources leave the user two playlists called "Mix".
		await runOutput(
			server,
			{
				playlists: [
					{ name: "Mix", id: { deezer: "a" }, songs: [own(tracks.midnightCity.id)] },
					{ name: "Mix", id: { deezer: "b" }, songs: [own(tracks.getLucky.id)] },
				],
			},
			{},
			{ appletId: "other" },
		);
		const { result, logs } = await runOutput(server, playlist("Mix", [own(tracks.heroes.id)]));

		expect(result.playlists[0]).toMatchObject({ status: "skipped", code: "ambiguous-playlist" });
		expect(lines(logs, "warn")).toEqual([
			expect.stringContaining('2 of your Tidal playlists are called "Mix"'),
		]);
		expect(server.created()).toHaveLength(2);
	});

	test("a links file that can't be read is started afresh, with a warning", async () => {
		const server = serve();
		mkdirSync(join(configDir, "playlist-links"), { recursive: true });
		writeFileSync(join(configDir, "playlist-links", "applet-applet.json"), "not json");
		const { result, logs } = await runOutput(server, {
			playlists: [{ name: "Gym", id: { deezer: "a" }, songs: [own(tracks.midnightCity.id)] }],
		});

		expect(result.playlists[0]?.status).toBe("written");
		expect(lines(logs, "warn")).toHaveLength(1);
		expect(links()).toEqual({ deezer: { a: playlistIds.gym } });
	});

	test("two unlinked source playlists sharing a name each get their own playlist, link and one warning", async () => {
		const server = serve();
		const { result, logs } = await runOutput(server, {
			playlists: [
				{ name: "Mix", id: { deezer: "a" }, songs: [own(tracks.midnightCity.id)] },
				{ name: "Mix", id: { deezer: "b" }, songs: [own(tracks.getLucky.id)] },
			],
		});

		expect(result.playlists.map((entry) => entry.status)).toEqual(["written", "written"]);
		const [first, second] = server.created();
		expect(links()).toEqual({ deezer: { a: first?.id, b: second?.id } });
		expect(lines(logs, "warn")).toEqual([
			expect.stringContaining('2 of your Tidal playlists are now called "Mix"'),
		]);
	});

	test("a source playlist with no id is found by name on every run, and keeps no link", async () => {
		const server = serve();
		await runOutput(server, playlist("Gym", [own(tracks.midnightCity.id)]));

		expect(held(server, playlistIds.gym)).toEqual([tracks.heroes.id, tracks.midnightCity.id]);
		expect(links()).toBeUndefined();
	});

	test("the link is kept under the ID space that sorts first", async () => {
		const server = serve();
		await runOutput(server, {
			playlists: [
				{ name: "Mix", id: { spotify: "s", deezer: "d" }, songs: [own(tracks.heroes.id)] },
			],
		});

		expect(links()).toEqual({ deezer: { d: server.created()[0]?.id } });
	});

	test("each applet keeps its own links, in one file swapped in whole, with no temporary file left", async () => {
		const server = serve();
		const source = { name: "Mix", id: { deezer: "a" }, songs: [own(tracks.heroes.id)] };
		await runOutput(server, { playlists: [source] }, {}, { appletId: "first" });
		const file = join(configDir, "playlist-links", "applet-first.json");
		const before = statSync(file).ino;
		await runOutput(
			server,
			{ playlists: [source, { name: "Gym", id: { deezer: "b" }, songs: [own(tracks.heroes.id)] }] },
			{},
			{ appletId: "first" },
		);
		await runOutput(
			server,
			{ playlists: [{ ...source, name: "Renamed" }] },
			{},
			{ appletId: "second" },
		);

		const [first, second] = server.created();
		expect(links("first")).toEqual({ deezer: { a: first?.id, b: playlistIds.gym } });
		expect(links("second")).toEqual({ deezer: { a: second?.id } });
		expect(statSync(file).ino).not.toBe(before);
		expect(readdirSync(join(configDir, "playlist-links")).sort()).toEqual([
			"applet-first.json",
			"applet-second.json",
		]);
	});

	test("the links file holds playlist ids only, and nothing else from Tidal is written to disk", async () => {
		const server = serve();
		await runOutput(server, {
			playlists: [{ name: "Gym", id: { deezer: "a" }, songs: [byIsrc(tracks.midnightCity)] }],
		});

		expect(readdirSync(configDir, { recursive: true }).sort()).toEqual([
			"playlist-links",
			join("playlist-links", "applet-applet.json"),
		]);
		expect(links()).toEqual({ deezer: { a: playlistIds.gym } });
	});
});

describe("matching", () => {
	/** `count` songs with well-formed ISRCs no fixture track has. */
	const unknownIsrcs = (count: number): SongInput[] =>
		Array.from({ length: count }, (_, index) => ({
			title: `Unknown ${index}`,
			artists: ["Nobody"],
			isrc: `GBZZZ${String(index).padStart(7, "0")}`,
		}));
	const isrcsAsked = (request: RecordedRequest | undefined) =>
		request?.query.get("filter[isrc]")?.split(",");

	test("a song with an ISRC is found by it, in the account's country, and the matcher takes Tidal's track", async () => {
		const server = serve();
		const { result } = await runOutput(
			server,
			playlist("New mix", [byIsrc(tracks.dreams), byIsrc(tracks.getLucky)]),
		);

		expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [] });
		const [lookup] = lookups(server);
		expect(isrcsAsked(lookup)).toEqual([tracks.dreams.isrc, tracks.getLucky.isrc]);
		expect(lookup?.query.get("countryCode")).toBe(fakeCountry);
		expect(held(server, server.created()[0]?.id ?? "")).toEqual([
			tracks.dreams.id,
			tracks.getLucky.id,
		]);
	});

	test(`ISRCs are looked up ${isrcsPerRequest} to a request`, async () => {
		const server = serve();
		await runOutput(server, playlist("New mix", [byIsrc(tracks.heroes), ...unknownIsrcs(24)]));

		expect(lookups(server).map((request) => isrcsAsked(request)?.length)).toEqual([20, 5]);
	});

	test("a song carrying its own Tidal id is never looked up, though it has an ISRC", async () => {
		const server = serve();
		await runOutput(
			server,
			playlist("New mix", [{ ...own(tracks.heroes.id), isrc: tracks.heroes.isrc }]),
		);

		expect(lookups(server)).toEqual([]);
	});

	test("a song in two playlists is looked up once in a call", async () => {
		const server = serve();
		await runOutput(server, {
			playlists: [
				{ name: "One", songs: [byIsrc(tracks.heroes)] },
				{ name: "Two", songs: [byIsrc(tracks.heroes), byIsrc(tracks.dreams)] },
			],
		});

		expect(lookups(server).map(isrcsAsked)).toEqual([[tracks.heroes.isrc], [tracks.dreams.isrc]]);
		expect(held(server, server.created()[1]?.id ?? "")).toEqual([
			tracks.heroes.id,
			tracks.dreams.id,
		]);
	});

	for (const refusal of ["refused-403", "refused-404"] as const) {
		test(`a lookup Tidal refuses (${refusal}) is off for the rest of the call, with one info line, and its songs go to search`, async () => {
			const server = serve({ isrcLookup: refusal });
			const { result, logs } = await runOutput(server, {
				playlists: [
					{
						name: "One",
						songs: [own(tracks.getLucky.id), byIsrc(tracks.heroes), ...unknownIsrcs(25)],
					},
					{ name: "Two", songs: [own(tracks.getLucky.id), byIsrc(tracks.dreams)] },
				],
			});

			expect(lookups(server)).toHaveLength(1);
			expect(lines(logs, "info").filter((line) => line === isrcLookupRefused)).toHaveLength(1);
			expect(result.playlists).toEqual([
				{ status: "written", playlist: 0, unmatched: Array.from({ length: 25 }, (_, i) => i + 2) },
				{ status: "written", playlist: 1, unmatched: [] },
			]);
		});
	}

	test("a lookup answered with empty data sends its songs to search, and leaves the lookup on", async () => {
		const server = serve({ isrcLookup: "empty-200" });
		const { result, logs } = await runOutput(server, {
			playlists: [
				{ name: "One", songs: [own(tracks.getLucky.id), byIsrc(tracks.heroes)] },
				{ name: "Two", songs: [own(tracks.getLucky.id), byIsrc(tracks.dreams)] },
			],
		});

		expect(lookups(server)).toHaveLength(2);
		expect(lines(logs, "info")).not.toContain(isrcLookupRefused);
		expect(result.playlists.map((entry) => entry.status === "written" && entry.unmatched)).toEqual([
			[],
			[],
		]);
		expect(held(server, server.created()[1]?.id ?? "")).toEqual([
			tracks.getLucky.id,
			tracks.dreams.id,
		]);
	});

	test("a lookup answered 5xx sends that batch to search with a debug line, and the next batch is still looked up", async () => {
		const server = serve({
			routes: [times(1, "/tracks", () => errorResponse(503, "UNAVAILABLE", "Try later"))],
		});
		const { result, logs } = await runOutput(
			server,
			playlist("New mix", [byIsrc(tracks.heroes), ...unknownIsrcs(19), byIsrc(tracks.dreams)]),
		);

		expect(lookups(server)).toHaveLength(2);
		expect(lines(logs, "debug")).toEqual([expect.stringContaining("503")]);
		expect(result.playlists[0]).toEqual({
			status: "written",
			playlist: 0,
			unmatched: Array.from({ length: 19 }, (_, i) => i + 1),
		});
		expect(searches(server).map(searchedFor)).toContain("Heroes David Bowie");
	});

	describe("by search", () => {
		test("with the ISRC lookup refused, songs carrying ISRCs are found by title and first artist, and the ISRC picks the track", async () => {
			const server = serve({ isrcLookup: "refused-403" });
			const { result } = await runOutput(
				server,
				playlist("New mix", [
					byIsrc(tracks.midnightCity),
					byIsrc(tracks.heroes),
					byIsrc(tracks.getLucky),
				]),
			);

			expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [] });
			// Search ranks another release of Midnight City first; its ISRC is not the song's.
			expect(held(server, server.created()[0]?.id ?? "")).toEqual([
				tracks.midnightCity.id,
				tracks.heroes.id,
				tracks.getLucky.id,
			]);
			const [first] = searches(server);
			expect(first && searchedFor(first)).toBe("Midnight City M83");
			expect(first?.query.get("countryCode")).toBe(fakeCountry);
			expect(first?.query.get("include")).toBe("tracks.artists,tracks.albums");
		});

		test("a song with no ISRC is found by search with the lookup on", async () => {
			const server = serve();
			const { result } = await runOutput(
				server,
				playlist("New mix", [
					{ title: "Dreams (Live)", artists: ["Fleetwood Mac", "Someone Else"] },
				]),
			);

			expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [] });
			expect(lookups(server)).toEqual([]);
			expect(searches(server).map(searchedFor)).toEqual(["Dreams (Live) Fleetwood Mac"]);
		});

		test("when the full title finds no match, the title cut before its first bracket, dash or colon is searched", async () => {
			const server = serve({ isrcLookup: "refused-403" });
			const { result } = await runOutput(
				server,
				playlist("New mix", [
					{ ...byIsrc(tracks.midnightCity), title: "Midnight City (Extended Mix)" },
				]),
			);

			expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [] });
			expect(searches(server).map(searchedFor)).toEqual([
				"Midnight City (Extended Mix) M83",
				"Midnight City M83",
			]);
		});

		test("curly and straight quotes, a curly apostrophe, a colon and accented letters all match", async () => {
			const server = serve();
			const { result } = await runOutput(
				server,
				playlist("New mix", [
					{ title: "“Heroes”", artists: ["David Bowie"] },
					{ title: '"Heroes"', artists: ["“David Bowie”"] },
					{ title: "Let’s Dance", artists: ["David Bowie"] },
					{ title: "Star Wars: Main Title", artists: ["John Williams"] },
					{ title: "Hoppípolla", artists: ["Sigur Rós"] },
				]),
			);

			expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [1] });
			expect(held(server, server.created()[0]?.id ?? "")).toEqual([
				tracks.heroes.id,
				tracks.letsDance.id,
				tracks.starWars.id,
				tracks.hoppipolla.id,
			]);
			expect(searches(server).map(searchedFor)).toEqual([
				"Heroes David Bowie",
				"Let's Dance David Bowie",
				"Star Wars: Main Title John Williams",
				"Hoppípolla Sigur Rós",
			]);
		});

		test("an identical query is sent once in a call, across songs and playlists", async () => {
			const server = serve({ isrcLookup: "refused-404" });
			await runOutput(server, {
				playlists: [
					{ name: "One", songs: [byIsrc(tracks.heroes), notOnTidal] },
					{ name: "Two", songs: [{ ...byIsrc(tracks.heroes), id: {} }, notOnTidal] },
				],
			});

			expect(searches(server).map(searchedFor)).toEqual([
				"Heroes David Bowie",
				"Not On Tidal Nobody",
			]);
		});

		test(`a query is cut to ${searchQueryLength} characters, counting each emoji as one`, async () => {
			const server = serve();
			const title = `${"🎵".repeat(searchQueryLength)} Song`;
			await runOutput(server, playlist("New mix", [{ title, artists: ["Someone"] }]));

			expect(searches(server).map((request) => [...searchedFor(request)].length)).toEqual([
				searchQueryLength,
			]);
		});

		test("only the first page of a search is read", async () => {
			const server = serve({ pageSize: 1, isrcLookup: "refused-403" });
			await runOutput(server, playlist("New mix", [byIsrc(tracks.midnightCity)]));

			expect(searches(server).map((request) => request.path)).toEqual(["/searchResults"]);
		});

		for (const status of [400, 500, 503]) {
			test(`a search answered ${status} leaves only the songs that sent it unmatched, each with a debug line`, async () => {
				const server = serve({
					routes: [
						(request) =>
							searchedFor(request).startsWith("Heroes")
								? errorResponse(status, "FAILED", "No search")
								: undefined,
					],
				});
				const { result, logs } = await runOutput(
					server,
					playlist("New mix", [
						{ title: "“Heroes”", artists: ["David Bowie"] },
						{ title: "Let’s Dance", artists: ["David Bowie"] },
						{ title: '"Heroes"', artists: ["David Bowie"] },
					]),
				);

				expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [0, 2] });
				expect(lines(logs, "debug")).toEqual([
					expect.stringContaining(String(status)),
					expect.stringContaining(String(status)),
				]);
				expect(searches(server)).toHaveLength(2);
			});
		}

		test("a token refused on a search throws", async () => {
			const server = serve({
				routes: [on("/searchResults", () => errorResponse(401, "UNAUTHORIZED", "Expired"))],
			});

			await expect(
				runOutput(server, playlist("New mix", [{ title: "Get Lucky", artists: ["Daft Punk"] }])),
			).rejects.toMatchObject({ code: "invalid-credentials" });
		});
	});

	test("a song repeated in a playlist is written once, and the repeat is unmatched with a warning", async () => {
		const server = serve();
		const { result, logs } = await runOutput(
			server,
			playlist("New mix", [byIsrc(tracks.heroes), own(tracks.getLucky.id), own(tracks.heroes.id)]),
		);

		expect(result.playlists[0]).toEqual({ status: "written", playlist: 0, unmatched: [2] });
		expect(lines(logs, "warn")).toEqual([expect.stringContaining('"New mix"')]);
		expect(held(server, server.created()[0]?.id ?? "")).toEqual([
			tracks.heroes.id,
			tracks.getLucky.id,
		]);
	});
});

describe("results", () => {
	test("skips an empty playlist without a request for it", async () => {
		const server = serve();
		const { result } = await runOutput(server, playlist("Gym", []));

		expect(result.playlists[0]).toMatchObject({ status: "skipped", code: "empty" });
		expect(writes(server)).toEqual([]);
	});

	test("skips a playlist where nothing matched, with a warning, and creates nothing", async () => {
		const server = serve();
		const { result, logs } = await runOutput(server, playlist("New mix", [notOnTidal]));

		expect(result.playlists[0]).toMatchObject({ status: "skipped", code: "no-matches" });
		expect(lines(logs, "warn")).toEqual([expect.stringContaining('"New mix"')]);
		expect(writes(server)).toEqual([]);
	});

	test("a refused write fails that playlist only, with the status, and the next is still written", async () => {
		const server = serve({
			routes: [
				on(
					`/playlists/${playlistIds.gym}/relationships/items`,
					() => errorResponse(500, "INTERNAL", "Something broke"),
					"POST",
				),
			],
		});
		const { result, logs } = await runOutput(server, {
			playlists: [
				{ name: "Gym", songs: [own(tracks.midnightCity.id)] },
				{ name: "Focus", songs: [own(tracks.heroes.id)] },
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
		expect(lines(logs, "error")).toEqual([expect.stringContaining('"Gym"')]);
	});

	test("a playlist Tidal won't let the user write to fails, and the next is still written", async () => {
		const server = serve({
			routes: [
				on(
					`/playlists/${playlistIds.sharedMix}/relationships/items`,
					() => errorResponse(403, "UNAUTHORIZED", "Access forbidden"),
					"POST",
				),
			],
		});
		const { result } = await runOutput(server, {
			playlists: [
				{ name: "Shared Mix", songs: [own(tracks.midnightCity.id)] },
				{ name: "Gym", songs: [own(tracks.midnightCity.id)] },
			],
		});

		expect(result.playlists.map((entry) => entry.status)).toEqual(["failed", "written"]);
		expect(result.playlists[0]).toMatchObject({ message: expect.stringContaining("403") });
	});

	test("conformance's invariants hold for a mixed result", async () => {
		const server = serve();
		const songs: SongDictInput = {
			playlists: [
				{ name: "Empty", songs: [] },
				{ name: "Gym", songs: [own(tracks.midnightCity.id), own(unavailableTrackId)] },
			],
		};
		const { result } = await runOutput(server, songs);

		expect(outputResultIssues(result, StrictSongDict.parse(songs))).toEqual([]);
	});
});

describe("errors", () => {
	const gym = playlist("Gym", [byIsrc(tracks.midnightCity)]);

	for (const [what, path, method] of [
		["the account", "/users/me", "GET"],
		["the lookup", "/tracks", "GET"],
		["an add", `/playlists/${playlistIds.gym}/relationships/items`, "POST"],
	] as const) {
		test(`a token refused on ${what} throws, rather than failing one playlist`, async () => {
			const server = serve({
				routes: [on(path, () => errorResponse(401, "UNAUTHORIZED", "Expired"), method)],
			});
			await expect(runOutput(server, gym)).rejects.toMatchObject({ code: "invalid-credentials" });
		});
	}

	test("throws when Tidal can't be reached at all", async () => {
		const server = serve();
		await server.stop();
		await expect(runOutput(server, gym)).rejects.toMatchObject({ code: "unreachable" });
	});

	test("a 429 on a write is waited out, retried with the same idempotency key, and logged at info", async () => {
		const server = serve({
			routes: [
				times(2, `/playlists/${playlistIds.gym}/relationships/items`, () => rateLimited(3), "POST"),
			],
		});
		const waits: number[] = [];
		const { result } = await runOutput(
			server,
			gym,
			{},
			{
				sleep: async (ms) => {
					waits.push(ms);
				},
			},
		);

		expect(result.playlists[0]?.status).toBe("written");
		expect(waits).toEqual([3000, 3000]);
		const keys = writes(server).map((request) => request.headers.get("Idempotency-Key"));
		expect(keys).toHaveLength(3);
		expect(new Set(keys).size).toBe(1);
	});

	test("a 429 past the retries allowed stops the run at that playlist, naming it, and writes no more", async () => {
		const server = serve({
			routes: [
				times(
					rateLimit.retriesPerRequest + 1,
					`/playlists/${playlistIds.gym}/relationships/items`,
					() => rateLimited(1),
					"POST",
				),
			],
		});
		const logs: LogEntry[] = [];
		const outcome = runOutput(
			server,
			{
				playlists: [
					{ name: "Gym", songs: [own(tracks.midnightCity.id)] },
					{ name: "Focus", songs: [own("777")] },
				],
			},
			{},
			{ logs },
		);

		await expect(outcome).rejects.toMatchObject({ code: "rate-limited", status: 429 });
		expect(lines(logs, "error")).toEqual([expect.stringContaining('"Gym"')]);
		expect(held(server, playlistIds.focus)).not.toContain("777");
	});

	test("waits past the call's allowance throw unwaited", async () => {
		const server = serve({
			routes: [times(1, "/tracks", () => rateLimited(rateLimit.totalWaitMs / 1000 + 1))],
		});
		const waits: number[] = [];
		const outcome = runOutput(
			server,
			gym,
			{},
			{
				sleep: async (ms) => {
					waits.push(ms);
				},
			},
		);

		await expect(outcome).rejects.toMatchObject({ code: "rate-limited" });
		expect(waits).toEqual([]);
	});

	test("no request, log line, result or error carries the token", async () => {
		const server = serve({
			routes: [
				on(
					`/playlists/${playlistIds.focus}/relationships/items`,
					() => errorResponse(500, "INTERNAL", "Something broke"),
					"POST",
				),
			],
		});
		const { result, logs } = await runOutput(
			server,
			{
				playlists: [
					{
						name: "New mix",
						description: "Made elsewhere",
						songs: [own(tracks.getLucky.id), byIsrc(tracks.heroes)],
					},
					{ name: "Focus", songs: [own(tracks.dreams.id)] },
					{ name: "Road Trip", songs: [own(tracks.heroes.id)] },
				],
			},
			{ existing: "update" },
		);
		const refused = await runOutput(server, gym, {}, { token: "stale-tidal-token" }).catch(
			(error: unknown) => error,
		);

		expect(result.playlists.map((entry) => entry.status)).toEqual(["written", "failed", "written"]);
		expect(refused).toBeInstanceOf(Error);
		const seen = JSON.stringify([
			server.requests.map((request) => [request.url, request.body]),
			logs,
			result,
			String(refused),
		]);
		expect(seen).not.toContain(fakeToken);
		expect(seen).not.toContain("stale-tidal-token");
	});
});

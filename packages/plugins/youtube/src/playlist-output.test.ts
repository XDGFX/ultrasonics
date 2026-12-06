import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	createRunContext,
	type LogEntry,
	type OutputResult,
	type PlaylistInput,
	type Plugin,
	RunPayload,
	type SongDictInput,
	type SongInput,
} from "@ultrasonics/plugin-sdk";
import {
	type FakeYouTube,
	fakeToken,
	goneVideoId,
	googleError,
	on,
	playlistIds,
	type RecordedRequest,
	type Route,
	startFakeYouTube,
	times,
} from "../test/fake-youtube.ts";
import { createYouTubePlugin } from "./index.ts";
import { missWords, resetsAt } from "./playlist-output.ts";
import { dailyCaps, writeCost } from "./quota-ledger.ts";
import { STORE_FILE, STORE_VERSION } from "./store.ts";
import { rateLimit } from "./youtube-client.ts";

let fake: FakeYouTube | undefined;
/** The plugin's config directory; every run in one test shares it, as one install's runs do. */
let configDir: string;
/** Noon on 7 December 2026, Pacific time. */
const noon = Date.UTC(2026, 11, 7, 20);
const clock = { now: noon };
const day = 24 * 3600 * 1000;

beforeEach(() => {
	configDir = mkdtempSync(join(tmpdir(), "ultrasonics-youtube-test-"));
	clock.now = noon;
});
afterEach(async () => {
	await fake?.stop();
	fake = undefined;
	rmSync(configDir, { recursive: true, force: true });
});

function serve(...routes: Route[]): FakeYouTube {
	fake = startFakeYouTube(routes);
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
	server: FakeYouTube,
	songs: SongDictInput,
	instance: Record<string, unknown> = {},
	options: RunOptions = {},
): Promise<Run> {
	const plugin: Plugin = createYouTubePlugin({
		apiBase: server.apiBase,
		now: () => clock.now,
		...(options.sleep ? { sleep: options.sleep } : {}),
	});
	const logs = options.logs ?? [];
	const payload = RunPayload.parse({
		component: "outputs",
		appletId: options.appletId ?? "applet",
		runId: "run",
		deadlineMs: clock.now + 60_000,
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
	if (result === undefined) throw new Error("youtube has no outputs handler");
	return { result, logs };
}

/** A song that carries its own YouTube id. */
const own = (videoId: string): SongInput => ({
	title: `Song ${videoId}`,
	artists: ["Someone"],
	id: { youtube: videoId },
});
/** A well-formed video id the fake takes, though its catalogue lacks it. */
const newId = (index: number, prefix = "N") => `${prefix}${String(index).padStart(10, "0")}`;
const newIds = (count: number, prefix = "N") =>
	Array.from({ length: count }, (_, index) => newId(index, prefix));

const playlist = (
	name: string,
	songs: SongInput[],
	id: Record<string, string> = {},
	extra: Partial<PlaylistInput> = {},
): PlaylistInput => ({ name, songs, id, ...extra });
const dict = (...playlists: PlaylistInput[]): SongDictInput => ({ playlists });

const lines = (logs: LogEntry[], level: LogEntry["level"]) =>
	logs.filter((entry) => entry.level === level).map((entry) => entry.message);

const writes = (server: FakeYouTube): RecordedRequest[] =>
	server.requests.filter((request) => request.method !== "GET");
const creates = (server: FakeYouTube) =>
	server.requests.filter((request) => request.method === "POST" && request.path === "/playlists");
const adds = (server: FakeYouTube) =>
	server.requests.filter(
		(request) => request.method === "POST" && request.path === "/playlistItems",
	);
const deletes = (server: FakeYouTube) =>
	server.requests.filter((request) => request.method === "DELETE");
/** The video each add asked for, in order. */
const addedVideos = (server: FakeYouTube) =>
	adds(server).map(
		(request) =>
			(request.body as { snippet: { resourceId: { videoId: string } } }).snippet.resourceId.videoId,
	);
const addedTo = (server: FakeYouTube) =>
	adds(server).map(
		(request) => (request.body as { snippet: { playlistId: string } }).snippet.playlistId,
	);
const linksFile = (appletId = "applet") =>
	JSON.parse(
		readFileSync(join(configDir, "playlist-links", `applet-${appletId}.json`), "utf8"),
	) as Record<string, string>;

describe("the target playlist", () => {
	test("is the source's own YouTube playlist when the user owns it, whatever it is called", async () => {
		const server = serve();
		const video = newId(0);
		const { result } = await runOutput(
			server,
			dict(playlist("Renamed elsewhere", [own(video)], { youtube: playlistIds.roadTrip })),
		);
		expect(result.playlists).toEqual([{ playlist: 0, status: "written", unmatched: [] }]);
		expect(creates(server)).toHaveLength(0);
		expect(addedTo(server)).toEqual([playlistIds.roadTrip]);
	});

	test("is found by name on a first run, which links it, and by the link after a rename", async () => {
		const server = serve();
		const [first, second] = [newId(0), newId(1)];
		await runOutput(server, dict(playlist(" Gym ", [own(first)], { spotify: "37i9" })));
		expect(linksFile()).toEqual({ "spotify:37i9": playlistIds.gym });

		await runOutput(server, dict(playlist("Lifting", [own(second)], { spotify: "37i9" })));
		expect(creates(server)).toHaveLength(0);
		expect(addedTo(server)).toEqual([playlistIds.gym, playlistIds.gym]);
	});

	test("falls back to the name when the linked playlist was deleted on YouTube", async () => {
		const server = serve();
		const [first, second] = [newId(0), newId(1)];
		await runOutput(server, dict(playlist("Morning", [own(first)], { spotify: "m" })));
		const [made] = server.inserted;
		server.deletePlaylist(made as string);
		const remade = server.addPlaylist("Morning");

		await runOutput(server, dict(playlist("Morning", [own(second)], { spotify: "m" })));
		expect(creates(server)).toHaveLength(1);
		expect(server.videosIn(remade)).toEqual([second]);
		expect(linksFile()).toEqual({ "spotify:m": remade });
	});

	test("is never guessed between two of the user's playlists that share the name", async () => {
		const server = serve();
		server.addPlaylist("Gym");
		const { result, logs } = await runOutput(server, dict(playlist("Gym", [own("ArtTrack001")])));
		expect(result.playlists).toEqual([
			{ playlist: 0, status: "skipped", code: "ambiguous-playlist", message: expect.any(String) },
		]);
		expect(writes(server)).toHaveLength(0);
		expect(lines(logs, "warn")).toHaveLength(1);
	});

	test("two unlinked sources sharing a name make two playlists and two links, with one warning", async () => {
		const server = serve();
		const [a, b] = [newId(0), newId(1)];
		const { result, logs } = await runOutput(
			server,
			dict(playlist("Chill", [own(a)], { plex: "1" }), playlist("Chill", [own(b)], { plex: "2" })),
		);
		expect(result.playlists.map((entry) => entry.status)).toEqual(["written", "written"]);
		expect(creates(server)).toHaveLength(2);
		const links = linksFile();
		expect(Object.keys(links).sort()).toEqual(["plex:1", "plex:2"]);
		expect(links["plex:1"]).not.toBe(links["plex:2"]);
		expect(lines(logs, "warn").filter((line) => line.includes("Chill"))).toHaveLength(1);
	});
});

describe("writing", () => {
	test("creates a missing playlist with its name, description and visibility, then adds in order", async () => {
		const server = serve();
		const videos = newIds(3);
		const long = "x".repeat(200);
		await runOutput(
			server,
			dict(playlist(long, videos.map(own), {}, { description: "For the road" })),
			{ visibility: "unlisted" },
		);
		expect(creates(server).map((request) => request.body)).toEqual([
			{
				snippet: { title: "x".repeat(150), description: "For the road" },
				status: { privacyStatus: "unlisted" },
			},
		]);
		expect(addedVideos(server)).toEqual(videos);
		expect(server.videosIn(server.inserted[0] as string)).toEqual(videos);
		// No position is sent, so each lands at the end.
		for (const request of adds(server)) {
			expect(request.body).not.toHaveProperty("snippet.position");
		}
	});

	test("a new playlist is private unless chosen otherwise, and sends no blank description", async () => {
		const server = serve();
		await runOutput(server, dict(playlist("New", [own("ArtTrack001")])));
		expect(creates(server).map((request) => request.body)).toEqual([
			{ snippet: { title: "New" }, status: { privacyStatus: "private" } },
		]);
	});

	test("append adds only the videos the playlist doesn't hold, and removes nothing", async () => {
		const server = serve();
		const fresh = newId(0);
		const { result } = await runOutput(
			server,
			dict(playlist("Focus", [own("ArtTrack002"), own(fresh)])),
		);
		expect(addedVideos(server)).toEqual([fresh]);
		expect(deletes(server)).toHaveLength(0);
		expect(result.playlists).toEqual([{ playlist: 0, status: "written", unmatched: [] }]);
	});

	test("update adds first, then removes what the source no longer has", async () => {
		const server = serve();
		const fresh = newId(0);
		await runOutput(
			server,
			dict(playlist("Focus", [own("ArtTrack001"), own("ArtTrack003"), own(fresh)])),
			{ existing: "update" },
		);
		const methods = writes(server).map((request) => request.method);
		expect(methods).toEqual(["POST", "DELETE", "DELETE"]);
		expect(server.videosIn(playlistIds.focus)).toEqual([
			"ArtTrack001",
			"ArtTrack003",
			"ArtTrack001",
			fresh,
		]);
	});

	test("update removes nothing when a source song matched nothing", async () => {
		const server = serve();
		const { result } = await runOutput(
			server,
			dict(playlist("Focus", [{ title: "No id", artists: ["Nobody"] }])),
			{ existing: "update" },
		);
		expect(result.playlists[0]).toMatchObject({ status: "skipped", code: "no-matches" });
		expect(writes(server)).toHaveLength(0);
	});

	test("a video YouTube no longer has is unmatched, and the rest are written", async () => {
		const server = serve();
		const fresh = newId(0);
		const { result, logs } = await runOutput(
			server,
			dict(playlist("Road trip", [own(goneVideoId), own(fresh)])),
		);
		expect(result.playlists).toEqual([{ playlist: 0, status: "written", unmatched: [0] }]);
		expect(lines(logs, "warn")).toHaveLength(1);
	});

	test("a video the playlist already holds, by YouTube's answer, counts as in it", async () => {
		const [present, fresh] = [newId(0), newId(1)];
		const server = serve(
			on(
				"/playlistItems",
				() => googleError("videoAlreadyInPlaylist"),
				(request) => request.method === "POST" && JSON.stringify(request.body).includes(present),
			),
		);
		const { result } = await runOutput(
			server,
			dict(playlist("Road trip", [own(present), own(fresh)])),
		);
		expect(result.playlists).toEqual([{ playlist: 0, status: "written", unmatched: [] }]);
	});

	test("a full playlist stops the adds, and the songs left are unmatched", async () => {
		const videos = newIds(4);
		let added = 0;
		const server = serve((request) => {
			if (request.method !== "POST" || request.path !== "/playlistItems") return undefined;
			added += 1;
			return added > 1 ? googleError("playlistContainsMaximumNumberOfVideos") : undefined;
		});
		const { result } = await runOutput(server, dict(playlist("Road trip", videos.map(own))));
		expect(adds(server)).toHaveLength(2);
		expect(result.playlists).toEqual([{ playlist: 0, status: "written", unmatched: [1, 2, 3] }]);
	});

	test("a refused write fails that playlist with its status and reason, and the next is written", async () => {
		const server = serve(
			on(
				"/playlistItems",
				() => googleError("backendError"),
				(request) =>
					request.method === "POST" && JSON.stringify(request.body).includes(playlistIds.roadTrip),
			),
		);
		const [a, b] = [newId(0), newId(1)];
		const { result } = await runOutput(
			server,
			dict(playlist("Road trip", [own(a)]), playlist("Gym", [own(b)])),
		);
		expect(result.playlists).toEqual([
			{
				playlist: 0,
				status: "failed",
				code: "service-error",
				message: expect.stringMatching(/500.*backendError/),
			},
			{ playlist: 1, status: "written", unmatched: [] },
		]);
	});
});

describe("songs", () => {
	test("one carrying an 11-character YouTube id is written; a repeat and any other song are unmatched", async () => {
		const server = serve();
		const { result } = await runOutput(
			server,
			dict(
				playlist("Road trip", [
					own("ArtTrack001"),
					{ title: "No id", artists: ["Nobody"] },
					own("ArtTrack001"),
					own("TooShort"),
				]),
			),
		);
		expect(result.playlists).toEqual([{ playlist: 0, status: "written", unmatched: [1, 2, 3] }]);
		expect(addedVideos(server)).toEqual(["ArtTrack001"]);
		expect(server.requests.some((request) => request.path === "/search")).toBe(false);
	});
});

describe("results", () => {
	test("an empty playlist is skipped as empty", async () => {
		const server = serve();
		const { result } = await runOutput(server, dict(playlist("Nothing", [])));
		expect(result.playlists).toEqual([
			{ playlist: 0, status: "skipped", code: "empty", message: expect.any(String) },
		]);
	});

	test("a playlist where nothing matched and nothing waits is skipped, creating nothing", async () => {
		const server = serve();
		const { result, logs } = await runOutput(
			server,
			dict(playlist("New one", [{ title: "No id", artists: ["Nobody"] }])),
		);
		expect(result.playlists).toEqual([
			{ playlist: 0, status: "skipped", code: "no-matches", message: expect.any(String) },
		]);
		expect(writes(server)).toHaveLength(0);
		expect(lines(logs, "warn")).toHaveLength(1);
	});

	test("each playlist logs one warning by reason and one count; each run logs the day's write units", async () => {
		const server = serve();
		const fresh = newId(0);
		const { logs } = await runOutput(
			server,
			dict(playlist("Road trip", [own(fresh), own(fresh), own("short")])),
		);
		const [warning, ...moreWarnings] = lines(logs, "warn");
		expect(moreWarnings).toEqual([]);
		expect(warning).toContain(`1 ${missWords.repeat}`);
		expect(warning).toContain(`1 ${missWords["no-video"]}`);
		const info = lines(logs, "info");
		expect(info).toHaveLength(2);
		expect(info[0]).toMatch(/^1 of 3 songs/);
		expect(info[1]).toContain(String(writeCost));
	});
});

/** Adds `count` new videos to Road trip, filling the ledger to `count * writeCost` units. */
const filling = (count: number) => playlist("Road trip", newIds(count, "F").map(own));

describe("the quota", () => {
	test("the output stops itself at the day's cap, with no 403, and the rest wait", async () => {
		const server = serve();
		const cap = dailyCaps.writeUnits / writeCost;
		const { result, logs } = await runOutput(server, dict(filling(cap + 1)));
		expect(adds(server)).toHaveLength(cap);
		expect(result.playlists).toEqual([{ playlist: 0, status: "written", unmatched: [cap] }]);
		expect(lines(logs, "info")[0]).toContain(resetsAt);
	});

	test("no playlist is created without room for it and one add", async () => {
		const server = serve();
		const room = dailyCaps.writeUnits / writeCost - 1;
		const { result } = await runOutput(
			server,
			dict(filling(room), playlist("New", [own("ArtTrack001")])),
		);
		expect(adds(server)).toHaveLength(room);
		expect(creates(server)).toHaveLength(0);
		expect(result.playlists[1]).toMatchObject({ status: "skipped", code: "quota-exhausted" });
	});

	test("update removes nothing while a song of the playlist waits", async () => {
		const server = serve();
		const fresh = newId(0);
		const cap = dailyCaps.writeUnits / writeCost;
		const { result } = await runOutput(
			server,
			dict(filling(cap), playlist("Focus", [own("ArtTrack001"), own(fresh)])),
			{ existing: "update" },
		);
		expect(deletes(server)).toHaveLength(0);
		expect(result.playlists[1]).toEqual({ playlist: 1, status: "written", unmatched: [1] });
	});

	test("Google refusing a write ends the playlist written so far and skips the rest, without throwing", async () => {
		const server = serve();
		// The playlists list and the items read, then two adds.
		server.quota.units = 2 + 2 * writeCost;
		const { result, logs } = await runOutput(
			server,
			dict(
				playlist("Road trip", newIds(4).map(own)),
				playlist("Gym", [own("ArtTrack001")]),
				playlist("Empty", []),
			),
		);
		expect(result.playlists).toEqual([
			{ playlist: 0, status: "written", unmatched: [2, 3] },
			{ playlist: 1, status: "skipped", code: "quota-exhausted", message: expect.any(String) },
			{ playlist: 2, status: "skipped", code: "empty", message: expect.any(String) },
		]);
		// Nothing is sent for Gym once Google has said no.
		expect(adds(server)).toHaveLength(3);
		expect(
			server.requests.filter((request) => request.query.get("playlistId") === playlistIds.gym),
		).toHaveLength(0);
		expect(lines(logs, "info")[0]).toContain(resetsAt);
	});

	test("a refusal another applet recorded stops this run's next write", async () => {
		let refused = false;
		const server = serve((request) => {
			if (refused || request.method !== "POST") return undefined;
			// Another applet of the account, sharing the store, is told the units are gone.
			const db = new Database(join(configDir, STORE_FILE));
			db.run("UPDATE quota SET units_exhausted = 1");
			db.close();
			refused = true;
			return undefined;
		});
		const { result } = await runOutput(server, dict(playlist("Road trip", newIds(3).map(own))));
		expect(adds(server)).toHaveLength(1);
		expect(result.playlists).toEqual([{ playlist: 0, status: "written", unmatched: [1, 2] }]);
	});

	test("a playlist with nothing in it yet is skipped as waiting for the quota", async () => {
		const server = serve();
		server.quota.units = 1;
		const { result } = await runOutput(server, dict(playlist("New", [own("ArtTrack001")])));
		expect(result.playlists).toEqual([
			{ playlist: 0, status: "skipped", code: "quota-exhausted", message: expect.any(String) },
		]);
	});

	test("once Google has refused, no later run that day sends a request; the next day's does", async () => {
		const server = serve();
		server.quota.units = 0;
		const songs = dict(playlist("Road trip", [own("ArtTrack001")]));
		await runOutput(server, songs);
		const sent = server.requests.length;

		server.quota.units = Number.POSITIVE_INFINITY;
		clock.now += 12 * 3600 * 1000 - 60_000; // 23:59 Pacific, 07:59 UTC the next day
		const { result } = await runOutput(server, songs);
		expect(server.requests).toHaveLength(sent);
		expect(result.playlists[0]).toMatchObject({ status: "skipped", code: "quota-exhausted" });

		clock.now += 2 * 60_000; // 00:01 Pacific, 08:01 on the same UTC day
		const next = await runOutput(server, songs);
		expect(next.result.playlists).toEqual([{ playlist: 0, status: "written", unmatched: [] }]);
	});

	test("a day the clocks change on lasts until its own midnight, in daylight time", async () => {
		const server = serve();
		const songs = dict(playlist("Road trip", [own("ArtTrack001")]));
		server.quota.units = 0;
		clock.now = Date.UTC(2026, 2, 8, 9, 30); // 01:30 PST on 8 March, before the clocks go forward
		await runOutput(server, songs);
		server.quota.units = Number.POSITIVE_INFINITY;
		const sent = server.requests.length;

		clock.now = Date.UTC(2026, 2, 9, 6, 50); // 23:50 PDT on 8 March, 9 March at UTC
		await runOutput(server, songs);
		expect(server.requests).toHaveLength(sent);

		clock.now = Date.UTC(2026, 2, 9, 7, 30); // 00:30 PDT on 9 March, 23:30 on 8 March at UTC−8
		const { result } = await runOutput(server, songs);
		expect(result.playlists).toEqual([{ playlist: 0, status: "written", unmatched: [] }]);
	});

	test("with the day's units gone before the run, only songs that could be written wait", async () => {
		const server = serve();
		server.quota.units = 0;
		const songs = dict(
			playlist("Road trip", [own("ArtTrack001"), { title: "No id", artists: ["Nobody"] }]),
		);
		await runOutput(server, songs);
		const { logs } = await runOutput(server, songs);
		const [warning] = lines(logs, "warn");
		expect(warning).toContain(`1 ${missWords.waiting}`);
		expect(warning).toContain(`1 ${missWords["no-video"]}`);
	});

	test("a long sync carries on each day from what the playlist holds, writing nothing twice", async () => {
		const server = serve();
		const videos = newIds(12);
		const songs = dict(playlist("Twelve", videos.map(own), { spotify: "twelve" }));
		const reads = 2;
		const inPlaylist: number[] = [];
		for (let run = 0; run < 3; run += 1) {
			// Room for five adds, after the reads (and on the first day, after the create).
			server.quota.units = reads + (run === 0 ? 6 : 5) * writeCost;
			const { result } = await runOutput(server, songs);
			const [entry] = result.playlists;
			if (entry?.status !== "written") throw new Error(`day ${run + 1} was ${entry?.status}`);
			inPlaylist.push(videos.length - entry.unmatched.length);
			// A second run the same day changes nothing.
			await runOutput(server, songs);
			clock.now += day;
		}
		expect(inPlaylist).toEqual([5, 10, 12]);
		expect(server.videosIn(server.inserted[0] as string)).toEqual(videos);
		expect(creates(server)).toHaveLength(1);
	});
});

describe("errors", () => {
	test("a refused token throws", async () => {
		const server = serve();
		const failure = await runOutput(
			server,
			dict(playlist("Road trip", [own("ArtTrack001")])),
			{},
			{
				token: "ya29.someone-elses",
			},
		).catch((error: unknown) => error);
		expect(failure).toMatchObject({ code: "invalid-credentials" });
	});

	test("a rate limit is retried within its bounds, then the output throws", async () => {
		const waits: number[] = [];
		const sleep = async (ms: number) => {
			waits.push(ms);
		};
		const ok = serve(times(1, "/playlistItems", () => googleError("rateLimitExceeded")));
		const { result } = await runOutput(
			ok,
			dict(playlist("Road trip", [own("ArtTrack001")])),
			{},
			{ sleep },
		);
		expect(result.playlists[0]).toMatchObject({ status: "written" });
		await ok.stop();

		const limited = serve(on("/playlistItems", () => googleError("rateLimitExceeded")));
		const failure = await runOutput(
			limited,
			dict(playlist("Road trip", [own("ArtTrack001")])),
			{},
			{
				sleep,
			},
		).catch((error: unknown) => error);
		expect(failure).toMatchObject({ code: "rate-limited" });
		expect(waits).toHaveLength(1 + rateLimit.retriesPerRequest);
	});

	test("no request URL, body, log line or error carries the token", async () => {
		const logs: LogEntry[] = [];
		const server = serve(
			on(
				"/playlistItems",
				() => googleError("backendError"),
				(r) => r.method === "POST",
			),
		);
		const { result } = await runOutput(
			server,
			dict(playlist("Road trip", [own("ArtTrack001")]), playlist("New", [own("ArtTrack002")])),
			{},
			{ logs },
		);
		const seen = [
			...server.requests.map((request) => `${request.url} ${JSON.stringify(request.body ?? "")}`),
			...logs.map((entry) => entry.message),
			JSON.stringify(result),
		].join("\n");
		expect(seen).toContain("backendError");
		expect(seen).not.toContain(fakeToken);
	});
});

describe("the store", () => {
	test("is youtube.db at the current version, keeping only today's quota row", async () => {
		const server = serve();
		await runOutput(server, dict(playlist("Road trip", [own("ArtTrack001")])));
		clock.now += day;
		await runOutput(server, dict(playlist("Road trip", [own("ArtTrack002")])));
		const db = new Database(join(configDir, STORE_FILE), { readonly: true });
		try {
			expect(
				db.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version,
			).toBe(STORE_VERSION);
			expect(db.query<{ day: string }, []>("SELECT day FROM quota").all()).toEqual([
				{ day: "2026-12-08" },
			]);
		} finally {
			db.close();
		}
	});

	test("a file that can't be read is moved aside with a warning, and the run goes on", async () => {
		const server = serve();
		writeFileSync(join(configDir, STORE_FILE), "not a database, just bytes ".repeat(100));
		const { result, logs } = await runOutput(
			server,
			dict(playlist("Road trip", [own("ArtTrack001")])),
		);
		expect(result.playlists[0]).toMatchObject({ status: "written" });
		expect(lines(logs, "warn")).toHaveLength(1);
		const files = readdirSync(configDir);
		expect(files).toContain(STORE_FILE);
		expect(files.filter((file) => file.startsWith(`${STORE_FILE}.`)).length).toBeGreaterThan(0);
	});
});

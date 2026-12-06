import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { SongInput } from "@ultrasonics/plugin-sdk";
import {
	type FakeYouTube,
	googleError,
	on,
	playlistIds,
	type RecordedRequest,
	type Route,
} from "../test/fake-youtube.ts";
import {
	addedVideos,
	adds,
	clock,
	day,
	deletes,
	dict,
	env,
	lines,
	noon,
	playlist,
	runOutput,
	serve,
	setUp,
	tearDown,
} from "../test/output-run.ts";
import { cacheAges } from "./match-cache.ts";
import { missWords } from "./playlist-output.ts";
import { dailyCaps } from "./quota-ledger.ts";
import { STORE_FILE } from "./store.ts";
import { maxResults } from "./youtube-client.ts";

beforeEach(setUp);
afterEach(tearDown);

const searches = (server: FakeYouTube): RecordedRequest[] =>
	server.requests.filter((request) => request.path === "/search");
/** `videos.list` calls asking only whether videos still exist: the cache's refreshes. */
const refreshes = (server: FakeYouTube) =>
	server.requests.filter(
		(request) => request.path === "/videos" && request.query.get("part") === "id",
	);

/** The studio recordings the fake's catalogue is searched for, with their lengths. */
const digitalLove: SongInput = {
	title: "Digital Love",
	artists: ["Daft Punk"],
	durationMs: 299_000,
};
const aroundTheWorld: SongInput = {
	title: "Around the World",
	artists: ["Daft Punk"],
	durationMs: 429_000,
};
const oneMoreTime: SongInput = {
	title: "One More Time",
	artists: ["Daft Punk"],
	durationMs: 320_000,
};
/** A song the catalogue has nothing for. */
const unknown = (index = 0): SongInput => ({
	title: `Unreleased ${index}`,
	artists: ["Nobody Known"],
});
/** One of the fake's generated art tracks, which a search finds by its title. */
const bulkSong = (index: number): SongInput => ({
	title: `Bulk song ${index + 1}`,
	artists: ["Bulk Band"],
	durationMs: 180_000,
});
const bulkVideo = (index: number) => `Bulk${String(index + 1).padStart(7, "0")}`;

describe("searching", () => {
	test("a song with no artists is unmatched with no search", async () => {
		const server = serve();
		const { result, logs } = await runOutput(
			server,
			dict(playlist("Road trip", [{ title: "Digital Love", artists: [] }])),
		);
		expect(result.playlists[0]).toMatchObject({ status: "skipped", code: "no-matches" });
		expect(lines(logs, "warn")[0]).toContain(`1 ${missWords["no-artist"]}`);
		expect(searches(server)).toEqual([]);
	});

	test("is one search.list for music videos, by first artist and title, with YouTube's operators taken out", async () => {
		const server = serve();
		const song: SongInput = {
			title: `  "Digital"   “Love” | -live-set  `,
			artists: ["Daft -Punk", "Someone Else"],
			isrc: "FRZ110000001",
		};
		await runOutput(server, dict(playlist("Road trip", [song])));
		expect(searches(server).map((request) => Object.fromEntries(request.query))).toEqual([
			{
				part: "snippet",
				type: "video",
				videoCategoryId: "10",
				maxResults: "25",
				q: "Daft Punk Digital Love live-set",
			},
		]);
	});

	test("reads the results' lengths with one videos.list", async () => {
		const server = serve();
		await runOutput(server, dict(playlist("Road trip", [digitalLove])));
		const reads = server.requests.filter((request) => request.path === "/videos");
		expect(reads.map((request) => request.query.get("part"))).toEqual(["snippet,contentDetails"]);
		expect(reads[0]?.query.get("id")?.split(",").sort()).toEqual(["ArtTrack001", "MusicVid007"]);
	});
});

describe("choosing the video", () => {
	test("YouTube Music's art track wins over a music video of the same song", async () => {
		const server = serve();
		const { result } = await runOutput(server, dict(playlist("Road trip", [digitalLove])));
		expect(result.playlists).toEqual([{ playlist: 0, status: "written", unmatched: [] }]);
		expect(addedVideos(server)).toEqual(["ArtTrack001"]);
	});

	test("art tracks are offered to the matcher first, so one wins a tie with a music video YouTube ranked higher", async () => {
		const server = serve();
		const cirrus: SongInput = { title: "Cirrus", artists: ["Bonobo"], durationMs: 348_000 };
		await runOutput(server, dict(playlist("Road trip", [cirrus])));
		const [read] = server.requests.filter((request) => request.path === "/videos");
		expect(read?.query.get("id")).toBe("MusicVid009,ArtTrack005");
		expect(addedVideos(server)).toEqual(["ArtTrack005"]);
	});

	test("a live version, a cover and a ten-hour loop are refused", async () => {
		const server = serve();
		const { result } = await runOutput(server, dict(playlist("Road trip", [aroundTheWorld])));
		const [read] = server.requests.filter((request) => request.path === "/videos");
		expect(read?.query.get("id")?.split(",").sort()).toEqual([
			"CoverVer001",
			"LiveVer0001",
			"LoopVer0001",
		]);
		expect(result.playlists[0]).toMatchObject({ status: "skipped", code: "no-matches" });
		expect(adds(server)).toEqual([]);
	});

	test("Artist - Title (Official Video) is matched when there is no art track", async () => {
		const server = serve();
		await runOutput(server, dict(playlist("Road trip", [oneMoreTime])));
		expect(addedVideos(server)).toEqual(["MusicVid008"]);
	});
});

describe("the match cache", () => {
	test("a second run searches for nothing the first matched or found no match for", async () => {
		const server = serve();
		const songs = dict(playlist("Road trip", [digitalLove, unknown()]));
		await runOutput(server, songs);
		expect(searches(server)).toHaveLength(2);
		const { result } = await runOutput(server, songs);
		expect(searches(server)).toHaveLength(2);
		expect(result.playlists).toEqual([{ playlist: 0, status: "written", unmatched: [1] }]);
	});

	test("is shared by songs with one ISRC, whatever else they carry", async () => {
		const server = serve();
		const isrc = "FRZ110000002";
		await runOutput(
			server,
			dict(
				playlist("Road trip", [{ ...digitalLove, isrc, id: { spotify: "a" } }]),
				playlist("New", [{ ...digitalLove, title: "Digital Love (2001)", isrc }]),
			),
		);
		expect(searches(server)).toHaveLength(1);
		expect(addedVideos(server)).toEqual(["ArtTrack001", "ArtTrack001"]);
	});

	for (const [call, refusal] of [
		["search.list", on("/search", () => googleError("backendError"))],
		["its videos.list", on("/videos", () => googleError("tooManyIds"))],
	] as const) {
		test(`a song whose ${call} YouTube can't answer waits, and is searched again on the next run`, async () => {
			let refusing = true;
			const route: Route = (request) => (refusing ? refusal(request) : undefined);
			const server = serve(route);
			const songs = dict(playlist("Road trip", [digitalLove, oneMoreTime]));
			const first = await runOutput(server, songs);
			expect(first.result.playlists[0]).toMatchObject({
				status: "skipped",
				code: "quota-exhausted",
			});
			expect(searches(server)).toHaveLength(2);

			refusing = false;
			const second = await runOutput(server, songs);
			expect(searches(server)).toHaveLength(4);
			expect(second.result.playlists).toEqual([{ playlist: 0, status: "written", unmatched: [] }]);
		});
	}

	test("a search YouTube can't answer isn't sent again in the same run for a song with the same key", async () => {
		const server = serve(on("/search", () => googleError("backendError")));
		const isrc = "FRZ110000003";
		await runOutput(
			server,
			dict(
				playlist("Road trip", [{ ...digitalLove, isrc }]),
				playlist("New", [{ ...digitalLove, isrc }]),
			),
		);
		expect(searches(server)).toHaveLength(1);
	});

	test("a video YouTube no longer has, by an add's answer, is searched for again on the next run", async () => {
		let refused = false;
		const server = serve((request) => {
			if (refused || request.method !== "POST" || request.path !== "/playlistItems")
				return undefined;
			refused = true;
			return googleError("videoNotFound");
		});
		const songs = dict(playlist("Road trip", [digitalLove]));
		const first = await runOutput(server, songs);
		expect(first.result.playlists[0]).toMatchObject({ status: "skipped", code: "no-matches" });
		await runOutput(server, songs);
		expect(searches(server)).toHaveLength(2);
		expect(addedVideos(server)).toEqual(["ArtTrack001", "ArtTrack001"]);
	});
});

describe("the day's searches", () => {
	test("stop at the cap with no 403, and the rest are searched the next Pacific day", async () => {
		const server = serve();
		const songs = dict(
			playlist(
				"Road trip",
				Array.from({ length: dailyCaps.searches + 2 }, (_, index) => unknown(index)),
			),
		);
		const { result, logs } = await runOutput(server, songs);
		expect(searches(server)).toHaveLength(dailyCaps.searches);
		expect(result.playlists[0]).toMatchObject({ status: "skipped", code: "quota-exhausted" });
		expect(lines(logs, "info").at(-1)).toContain(`${dailyCaps.searches} of ${dailyCaps.searches}`);

		clock.now += 11 * 3600 * 1000; // 23:00 Pacific, the next day in UTC
		await runOutput(server, songs);
		expect(searches(server)).toHaveLength(dailyCaps.searches);

		clock.now += 2 * 3600 * 1000; // 01:00 Pacific
		const next = await runOutput(server, songs);
		expect(searches(server)).toHaveLength(dailyCaps.searches + 2);
		expect(next.result.playlists[0]).toMatchObject({ status: "skipped", code: "no-matches" });
	});

	test("Google refusing a search stops them for the day; songs already found are still written", async () => {
		const server = serve();
		server.quota.searches = 3;
		const songs = dict(
			playlist(
				"Bulk",
				Array.from({ length: 5 }, (_, index) => bulkSong(index)),
			),
		);
		const { result } = await runOutput(server, songs);
		// The fourth is refused, and no fifth is sent.
		expect(searches(server)).toHaveLength(4);
		expect(result.playlists).toEqual([{ playlist: 0, status: "written", unmatched: [3, 4] }]);

		server.quota.searches = Number.POSITIVE_INFINITY;
		clock.now += day;
		const next = await runOutput(server, songs);
		expect(searches(server)).toHaveLength(6);
		expect(next.result.playlists).toEqual([{ playlist: 0, status: "written", unmatched: [] }]);
	});

	test("Google refusing a search's videos.list for want of units sends nothing more that day", async () => {
		const server = serve(
			on(
				"/videos",
				() => googleError("quotaExceeded"),
				(request) => request.query.get("part") === "snippet,contentDetails",
			),
		);
		const { result } = await runOutput(
			server,
			dict(playlist("Road trip", [digitalLove, oneMoreTime])),
		);
		expect(searches(server)).toHaveLength(1);
		expect(server.requests.filter((request) => request.path === "/playlistItems")).toEqual([]);
		expect(result.playlists[0]).toMatchObject({ status: "skipped", code: "quota-exhausted" });
	});

	test("update removes nothing while a song waits for a search", async () => {
		const server = serve();
		server.quota.searches = 0;
		const before = server.videosIn(playlistIds.focus);
		await runOutput(
			server,
			dict(
				playlist("Focus", [
					{ title: "Digital Love", artists: ["Daft Punk"], id: { youtube: "ArtTrack001" } },
					oneMoreTime,
				]),
			),
			{ existing: "update" },
		);
		expect(deletes(server)).toEqual([]);
		expect(server.videosIn(playlistIds.focus)).toEqual(before);
	});

	test("a long sync fills a 12-song playlist over three days at five searches a day", async () => {
		const server = serve();
		const songs = dict(
			playlist(
				"Twelve",
				Array.from({ length: 12 }, (_, index) => bulkSong(index)),
				{ spotify: "twelve" },
			),
		);
		const inPlaylist: number[] = [];
		for (let run = 0; run < 3; run += 1) {
			server.quota.searches = 5;
			const { result } = await runOutput(server, songs);
			const [entry] = result.playlists;
			if (entry?.status !== "written") throw new Error(`day ${run + 1} was ${entry?.status}`);
			inPlaylist.push(12 - entry.unmatched.length);
			clock.now += day;
		}
		expect(inPlaylist).toEqual([5, 10, 12]);
		expect(server.videosIn(server.inserted[0] as string)).toEqual(
			Array.from({ length: 12 }, (_, index) => bulkVideo(index)),
		);
	});
});

describe("the 30-day rule", () => {
	const after = (ms: number) => ms + 60_000;

	test("a cached video past 25 days is checked with one videos.list of ids, then used", async () => {
		const server = serve();
		const songs = dict(playlist("Road trip", [digitalLove]));
		await runOutput(server, songs);
		clock.now += after(cacheAges.refreshMs);
		await runOutput(server, songs);
		expect(refreshes(server).map((request) => request.query.get("id"))).toEqual(["ArtTrack001"]);
		expect(searches(server)).toHaveLength(1);

		// Vouched for afresh, so it lasts another 25 days.
		clock.now += after(cacheAges.refreshMs) - 2 * 60_000;
		await runOutput(server, songs);
		expect(refreshes(server)).toHaveLength(1);
		expect(searches(server)).toHaveLength(1);
	});

	test("a cached video the check leaves out is searched for again", async () => {
		const server = serve(
			on(
				"/videos",
				() => Response.json({ kind: "youtube#videoListResponse", items: [] }),
				(request) => request.query.get("part") === "id",
			),
		);
		const songs = dict(playlist("Road trip", [digitalLove]));
		await runOutput(server, songs);
		clock.now += after(cacheAges.refreshMs);
		await runOutput(server, songs);
		expect(refreshes(server)).toHaveLength(1);
		expect(searches(server)).toHaveLength(2);
	});

	test("a cached video that can't be checked is used until 30 days, then searched for again", async () => {
		const server = serve(
			on(
				"/videos",
				() => googleError("backendError"),
				(request) => request.query.get("part") === "id",
			),
		);
		const songs = dict(playlist("Road trip", [digitalLove]));
		await runOutput(server, songs);
		clock.now += after(cacheAges.refreshMs);
		await runOutput(server, songs);
		expect(searches(server)).toHaveLength(1);

		clock.now = after(noon + cacheAges.keepMs);
		await runOutput(server, songs);
		expect(searches(server)).toHaveLength(2);
	});

	test("once Google refuses a check for want of units, nothing more is checked or searched that day", async () => {
		let refusing = false;
		const server = serve(
			on(
				"/videos",
				() => googleError("quotaExceeded"),
				(request) => refusing && request.query.get("part") === "id",
			),
		);
		// One more cached video than one check can carry.
		const cached = Array.from({ length: maxResults + 1 }, (_, index) => bulkSong(index));
		await runOutput(server, dict(playlist("Bulk", cached)));
		const sent = searches(server).length;

		refusing = true;
		clock.now += after(cacheAges.refreshMs);
		const { result } = await runOutput(server, dict(playlist("Bulk", [...cached, unknown()])));
		expect(refreshes(server)).toHaveLength(1);
		expect(searches(server)).toHaveLength(sent);
		expect(result.playlists[0]).toMatchObject({ status: "skipped", code: "quota-exhausted" });
	});

	test("a check vouches only for rows still under 30 days, never one past it", async () => {
		const server = serve();
		const first: SongInput = { ...digitalLove, isrc: "FRZ110000004" };
		const second: SongInput = { ...digitalLove, isrc: "FRZ110000005" };
		await runOutput(server, dict(playlist("Road trip", [first])));
		clock.now += 6 * day;
		await runOutput(server, dict(playlist("Road trip", [second])));
		// The second song's match is due a check; the first's is past 30 days.
		clock.now += after(cacheAges.refreshMs);
		await runOutput(server, dict(playlist("Road trip", [second, first])));
		expect(refreshes(server)).toHaveLength(1);
		expect(searches(server)).toHaveLength(3);
	});

	test("a recorded non-match is searched for again after 30 days", async () => {
		const server = serve();
		const songs = dict(playlist("Road trip", [unknown()]));
		await runOutput(server, songs);
		clock.now += cacheAges.keepMs - 60_000;
		await runOutput(server, songs);
		expect(searches(server)).toHaveLength(1);
		clock.now += 2 * 60_000;
		await runOutput(server, songs);
		expect(searches(server)).toHaveLength(2);
	});

	test("every row 30 days old is deleted at the end of a run, asked for or not", async () => {
		const server = serve();
		await runOutput(server, dict(playlist("Road trip", [digitalLove, unknown()])));
		clock.now += cacheAges.keepMs;
		await runOutput(server, dict(playlist("Road trip", [oneMoreTime])));
		const db = new Database(join(env.configDir, STORE_FILE), { readonly: true });
		try {
			const rows = db.query<{ video_id: string | null }, []>("SELECT video_id FROM matches").all();
			expect(rows).toEqual([{ video_id: "MusicVid008" }]);
		} finally {
			db.close();
		}
	});
});

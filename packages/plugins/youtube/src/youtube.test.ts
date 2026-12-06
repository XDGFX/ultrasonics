import { afterEach, describe, expect, test } from "bun:test";
import {
	createRunContext,
	createTestContext,
	type LogEntry,
	type Plugin,
	RunPayload,
	type SongDictInput,
	StrictSongDict,
} from "@ultrasonics/plugin-sdk";
import {
	bulkSize,
	type FakeYouTube,
	fakeToken,
	googleError,
	on,
	playlistIds,
	type Route,
	startFakeYouTube,
	times,
	unreachableApiBase,
} from "../test/fake-youtube.ts";
import { createYouTubePlugin } from "./index.ts";
import { keepEveryVideo } from "./input-settings.ts";
import { noChannel } from "./youtube.ts";
import { quotaMessage, rateLimit } from "./youtube-client.ts";

let fake: FakeYouTube | undefined;
afterEach(async () => {
	await fake?.stop();
	fake = undefined;
});

function serve(routes: Route[] = [], pageSize?: number): FakeYouTube {
	fake = startFakeYouTube(routes, pageSize);
	return fake;
}

interface Read {
	songs: SongDictInput;
	logs: LogEntry[];
	/** How many times the handler asked for credentials. */
	credentialCalls: number;
}

/** Runs the `inputs` handler through the SDK harness, as the runner would. */
async function readInputs(
	server: FakeYouTube,
	instance: Record<string, unknown>,
	options: { sleep?: (ms: number) => Promise<void>; token?: string } = {},
): Promise<Read> {
	const plugin: Plugin = createYouTubePlugin({
		apiBase: server.apiBase,
		...(options.sleep ? { sleep: options.sleep } : {}),
	});
	const logs: LogEntry[] = [];
	let credentialCalls = 0;
	const payload = RunPayload.parse({
		component: "inputs",
		appletId: "applet",
		runId: "run",
		deadlineMs: Date.now() + 60_000,
		configDir: "/nonexistent",
		persistent: {},
		instance: plugin.instanceSettings.inputs?.parse(instance),
	});
	const context = createRunContext(
		payload,
		{
			credentials: async () => {
				credentialCalls += 1;
				return { accessToken: options.token ?? fakeToken };
			},
			log: (entry) => logs.push(entry),
		},
		{ declaresAuth: true },
	);
	const songs = await plugin.run.inputs?.(context);
	if (songs === undefined) throw new Error("youtube has no inputs handler");
	return { songs, logs, credentialCalls };
}

const lines = (logs: LogEntry[], level: LogEntry["level"]) =>
	logs.filter((entry) => entry.level === level).map((entry) => entry.message);

test("is an input and an output, asking to manage YouTube and nothing more, through the oauth2 flow", () => {
	const plugin: Plugin = createYouTubePlugin({ apiBase: "http://unused.invalid" });
	expect(plugin.name).toBe("youtube");
	expect(plugin.components).toEqual(["inputs", "outputs"]);
	expect(plugin.auth).toMatchObject({
		service: "youtube",
		flow: "oauth2",
		scopes: ["https://www.googleapis.com/auth/youtube"],
	});
});

const digitalLove = {
	title: "Digital Love",
	artists: ["Daft Punk"],
	album: "Discovery",
	date: "2001-03-12",
	durationMs: 299_000,
	id: { youtube: "ArtTrack001" },
};

describe("art tracks", () => {
	test("carry the description's artists, album and date, and their length", async () => {
		const { songs } = await readInputs(serve(), {
			source: "chosen",
			playlists: `https://www.youtube.com/playlist?list=${playlistIds.focus}`,
		});

		expect(StrictSongDict.safeParse(songs).success).toBe(true);
		expect(songs.playlists).toEqual([
			{
				name: "Focus",
				description: "Songs for deep work & nothing else",
				id: { youtube: playlistIds.focus },
				songs: [
					digitalLove,
					{
						title: "One Kiss",
						artists: ["Calvin Harris", "Dua Lipa"],
						album: "One Kiss",
						date: "2018-04-06",
						durationMs: 215_000,
						id: { youtube: "ArtTrack002" },
					},
					// A description that doesn't start "Provided to YouTube by": the channel is the artist.
					{
						title: "Says",
						artists: ["Nils Frahm"],
						durationMs: 498_000,
						id: { youtube: "ArtTrack003" },
					},
					// The third block is the ℗ line, so there is no album.
					{
						title: "Kerala",
						artists: ["Bonobo"],
						date: "2017-01-13",
						durationMs: 3_842_000,
						id: { youtube: "ArtTrack004" },
					},
					// The same video twice is carried twice.
					digitalLove,
				],
			},
		]);
	});
});

test("other videos take artist and title from the video's title, without a length", async () => {
	const { songs } = await readInputs(serve(), {
		source: "chosen",
		playlists: playlistIds.roadTrip,
	});

	expect(songs.playlists).toEqual([
		{
			name: "Road trip",
			id: { youtube: playlistIds.roadTrip },
			songs: [
				// `Artist - Song (Official Video)`
				{ title: "Do I Wanna Know?", artists: ["Arctic Monkeys"], id: { youtube: "MusicVid001" } },
				// An en dash, and a square-bracketed decoration
				{ title: "Karma Police", artists: ["Radiohead"], id: { youtube: "MusicVid002" } },
				// `Song - Artist` on the artist's channel, compared without case, swaps
				{ title: "Take Me to Church", artists: ["hozier"], id: { youtube: "MusicVid003" } },
				// No separator: the channel is the artist, without its trailing VEVO
				{ title: "Hello", artists: ["Adele"], id: { youtube: "MusicVid004" } },
				// A version marker stays; `[HD]` goes
				{
					title: "Bohemian Rhapsody (Live at Wembley)",
					artists: ["Queen"],
					id: { youtube: "MusicVid005" },
				},
				// An em dash; a credit stays for the matcher to read
				{
					title: "Uptown Funk (feat. Bruno Mars)",
					artists: ["Mark Ronson"],
					id: { youtube: "MusicVid006" },
				},
			],
		},
	]);
});

describe("odd items", () => {
	const chillhop = {
		title: "Chillhop Radio 24/7",
		artists: ["Chillhop Music"],
		id: { youtube: "LiveStream1" },
	};
	const oneKiss = expect.objectContaining({ id: { youtube: "ArtTrack002" } });
	// An art track still to premiere: its stated length isn't carried.
	const premiere = {
		title: "Day",
		artists: ["Nils Frahm"],
		album: "Day",
		date: "2027-01-20",
		id: { youtube: "Premiere001" },
	};

	test("music only leaves out what isn't music, and one warning says how to keep it", async () => {
		const { songs, logs } = await readInputs(serve(), {
			source: "chosen",
			playlists: playlistIds.gym,
		});

		// Left out: a deleted and a private video, one that isn't music, one with nothing for a title.
		// Live and upcoming broadcasts are carried, without a length.
		expect(songs.playlists[0]?.songs).toEqual([chillhop, oneKiss, premiere]);
		const warnings = lines(logs, "warn");
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain('"Gym"');
		expect(warnings[0]).toContain("4");
		expect(warnings[0]).toContain(keepEveryVideo);
		const read = lines(logs, "info").filter((line) => line.includes('"Gym"'));
		expect(read).toHaveLength(1);
		expect(read[0]).toContain("3");
	});

	test("every video keeps what isn't music, still leaving out what YouTube doesn't return", async () => {
		const { songs, logs } = await readInputs(serve(), {
			source: "chosen",
			playlists: playlistIds.gym,
			videos: "all",
		});

		expect(songs.playlists[0]?.songs).toEqual([
			{
				title: "How to tune a guitar",
				artists: ["Guitar Lessons"],
				id: { youtube: "NotMusic001" },
			},
			chillhop,
			oneKiss,
			premiere,
		]);
		const warnings = lines(logs, "warn");
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain("3");
		expect(warnings[0]).not.toContain(keepEveryVideo);
	});

	test("a playlist with nothing odd earns no warning, and one line saying what it read", async () => {
		const { logs } = await readInputs(serve(), { source: "chosen", playlists: playlistIds.focus });

		expect(lines(logs, "warn")).toEqual([]);
		expect(lines(logs, "info").filter((line) => line.includes('"Focus"'))).toHaveLength(1);
	});
});

describe("playlists i choose", () => {
	test("takes YouTube, YouTube Music and watch links and bare ids, in order, each once", async () => {
		const server = serve();
		const { songs, logs } = await readInputs(server, {
			source: "chosen",
			playlists: [
				`https://music.youtube.com/playlist?list=${playlistIds.album}`,
				`https://www.youtube.com/watch?v=MusicVid003&list=${playlistIds.saved}&index=2`,
				`https://m.youtube.com/playlist?list=${playlistIds.focus}`,
				playlistIds.unknown,
				playlistIds.roadTrip,
				`https://youtube.com/playlist?list=${playlistIds.focus}`,
			].join(", "),
		});

		expect(songs.playlists.map((playlist) => playlist.id)).toEqual([
			{ youtube: playlistIds.album },
			{ youtube: playlistIds.saved },
			{ youtube: playlistIds.focus },
			{ youtube: playlistIds.roadTrip },
		]);
		const lookups = server.requests.filter((r) => r.path === "/playlists");
		expect(lookups.map((r) => r.query.get("id"))).toEqual([
			[
				playlistIds.album,
				playlistIds.saved,
				playlistIds.focus,
				playlistIds.unknown,
				playlistIds.roadTrip,
			].join(","),
		]);
		const warnings = lines(logs, "warn");
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain(playlistIds.unknown);
	});

	test("looks playlists up 50 ids at a time", async () => {
		const server = serve();
		const ids = Array.from({ length: 55 }, (_, i) => `PLunknown${String(i).padStart(8, "0")}`);
		const { songs, logs } = await readInputs(server, {
			source: "chosen",
			playlists: ids.join(","),
		});

		expect(songs.playlists).toEqual([]);
		const lookups = server.requests.filter((r) => r.path === "/playlists");
		expect(lookups.map((r) => r.query.get("id")?.split(",").length)).toEqual([50, 5]);
		expect(lines(logs, "warn")).toHaveLength(55);
	});
});

describe("all my playlists", () => {
	test("reads every page of the playlists the user owns", async () => {
		const server = serve([], 2);
		const { songs } = await readInputs(server, { source: "all" });

		expect(songs.playlists.map((playlist) => playlist.name)).toEqual(["Focus", "Road trip", "Gym"]);
		const listings = server.requests.filter((r) => r.path === "/playlists");
		expect(listings.map((r) => r.query.get("mine"))).toEqual(["true", "true"]);
		expect(listings[1]?.query.get("pageToken")).not.toBeNull();
	});

	test("leaves out the playlists exclude names, by the shared name filter", async () => {
		const { songs } = await readInputs(serve(), { source: "all", exclude: "GYM, r?ad *" });

		expect(songs.playlists.map((playlist) => playlist.name)).toEqual(["Focus"]);
	});
});

describe("liked videos", () => {
	test("come as one playlist with the chosen name and no id, newest liked first", async () => {
		const server = serve();
		const { songs } = await readInputs(server, { source: "liked", name: "loved" });

		expect(songs.playlists).toEqual([
			{
				name: "loved",
				songs: [
					digitalLove,
					{
						title: "Do I Wanna Know?",
						artists: ["Arctic Monkeys"],
						id: { youtube: "MusicVid001" },
					},
					{
						title: "Says",
						artists: ["Nils Frahm"],
						durationMs: 498_000,
						id: { youtube: "ArtTrack003" },
					},
				],
			},
		]);
		const items = server.requests.filter((r) => r.path === "/playlistItems");
		expect(items.map((r) => r.query.get("playlistId"))).toEqual([playlistIds.liked]);
	});

	test("emit nothing, with a warning, when the channel names no liked playlist", async () => {
		const noLikes = () =>
			Response.json({
				kind: "youtube#channelListResponse",
				items: [
					{
						kind: "youtube#channel",
						id: "UCx",
						contentDetails: { relatedPlaylists: { likes: "" } },
					},
				],
			});
		const server = serve([on("/channels", noLikes)]);
		const { songs, logs } = await readInputs(server, { source: "liked" });

		expect(songs.playlists).toEqual([]);
		expect(lines(logs, "warn")).toHaveLength(1);
		expect(server.requests.some((r) => r.path === "/playlistItems")).toBe(false);
	});
});

test("reads every page of a long playlist, fetching its videos 50 at a time, at a unit a call", async () => {
	const server = serve();
	const { songs } = await readInputs(server, { source: "chosen", playlists: playlistIds.bulk });

	expect(songs.playlists[0]?.songs).toHaveLength(bulkSize);
	expect(songs.playlists[0]?.songs.at(-1)?.title).toBe(`Bulk song ${bulkSize}`);
	const pages = server.requests.filter((r) => r.path === "/playlistItems");
	expect(pages.map((r) => r.query.get("maxResults"))).toEqual(["50", "50", "50"]);
	expect(pages[0]?.query.get("pageToken")).toBeNull();
	const videoCalls = server.requests.filter((r) => r.path === "/videos");
	expect(videoCalls.map((r) => r.query.get("id")?.split(",").length)).toEqual([50, 50, 20]);
	// Every call is one quota unit: the lookup, three pages and three `videos.list` calls.
	expect(server.requests).toHaveLength(7);
});

test("asks for credentials before each request, and never puts the token in a URL or log", async () => {
	const server = serve();
	const { credentialCalls, logs } = await readInputs(server, {
		source: "chosen",
		playlists: [playlistIds.gym, playlistIds.unknown].join(","),
	});

	expect(credentialCalls).toBe(server.requests.length);
	for (const request of server.requests) expect(request.url).not.toContain(fakeToken);
	for (const entry of logs) expect(entry.message).not.toContain(fakeToken);
});

test("skips a chosen playlist it can't read with a warning naming it, and reads the rest", async () => {
	const { songs, logs } = await readInputs(serve(), {
		source: "chosen",
		playlists: [playlistIds.forbidden, playlistIds.gone, playlistIds.roadTrip].join(","),
	});

	expect(songs.playlists.map((playlist) => playlist.name)).toEqual(["Road trip"]);
	const warnings = lines(logs, "warn");
	expect(warnings).toHaveLength(2);
	expect(warnings[0]).toContain('"Locked away"');
	expect(warnings[0]).toContain("playlistItemsNotAccessible");
	expect(warnings[1]).toContain('"Gone since"');
	expect(warnings[1]).toContain("playlistNotFound");
});

describe("errors", () => {
	const chosen = { source: "chosen", playlists: playlistIds.roadTrip };
	const noWait = { sleep: async () => {} };

	test("a refused token throws, naming no token", async () => {
		const outcome = readInputs(serve(), chosen, { token: "stale-token" });

		await expect(outcome).rejects.toMatchObject({ code: "invalid-credentials", status: 401 });
		await expect(outcome).rejects.not.toThrow(/stale-token/);
	});

	test("a used-up quota fails the run with the quota message, even reading a playlist's items", async () => {
		const server = serve([on("/playlistItems", () => googleError("quotaExceeded"))]);

		await expect(readInputs(server, chosen)).rejects.toMatchObject({
			code: "quota",
			message: quotaMessage,
		});
	});

	test("a quota reason is matched by the word, whatever else it says", async () => {
		const granular = () =>
			Response.json(
				{ error: { code: 403, errors: [{ reason: "dailyLimitExceededQuotaBucket" }] } },
				{ status: 403 },
			);
		const server = serve([on("/playlists", granular)]);

		await expect(readInputs(server, chosen)).rejects.toMatchObject({ code: "quota" });
	});

	test("rateLimitExceeded and a 429 are waited out and retried, each wait logged", async () => {
		const waits: number[] = [];
		const server = serve([
			times(2, "/playlistItems", () => googleError("rateLimitExceeded")),
			times(1, "/videos", () => googleError("tooManyRequests", { "Retry-After": "7" })),
		]);
		const { songs, logs } = await readInputs(server, chosen, {
			sleep: async (ms) => void waits.push(ms),
		});

		expect(songs.playlists[0]?.songs).toHaveLength(6);
		// No Retry-After on Google's 403, so the fixed waits; the 429 says how long.
		expect(waits).toEqual([rateLimit.waitsMs[0], rateLimit.waitsMs[1], 7_000]);
		expect(lines(logs, "info").filter((line) => /playlistItems|videos/.test(line))).toHaveLength(3);
	});

	test("a per-user rate limit is waited out too, not taken for an unreadable playlist", async () => {
		const perUser = () =>
			Response.json(
				{ error: { code: 403, errors: [{ reason: "userRateLimitExceeded" }] } },
				{ status: 403 },
			);
		const server = serve([times(1, "/playlistItems", perUser)]);
		const { songs } = await readInputs(server, chosen, noWait);

		expect(songs.playlists[0]?.songs).toHaveLength(6);
	});

	test("a fourth rate limit on one request throws", async () => {
		const server = serve([
			times(rateLimit.retriesPerRequest + 1, "/playlistItems", () =>
				googleError("tooManyRequests"),
			),
		]);

		await expect(readInputs(server, chosen, noWait)).rejects.toMatchObject({
			code: "rate-limited",
		});
	});

	test("waits over a run add up, and one past the run's allowance throws unwaited", async () => {
		const first = rateLimit.totalWaitMs / 1000 - 20;
		const waits: number[] = [];
		const server = serve([
			times(1, "/playlists", () =>
				googleError("tooManyRequests", { "Retry-After": String(first) }),
			),
			times(1, "/playlistItems", () => googleError("tooManyRequests", { "Retry-After": "30" })),
		]);
		const outcome = readInputs(server, chosen, { sleep: async (ms) => void waits.push(ms) });

		await expect(outcome).rejects.toMatchObject({ code: "rate-limited" });
		expect(waits).toEqual([first * 1000]);
	});

	test("a 5xx throws", async () => {
		const server = serve([on("/videos", () => new Response("boom", { status: 503 }))]);

		await expect(readInputs(server, chosen)).rejects.toMatchObject({
			code: "service-error",
			status: 503,
		});
	});
});

describe("test()", () => {
	async function testWith(apiBase: string, token = fakeToken) {
		const plugin: Plugin = createYouTubePlugin({ apiBase, sleep: async () => {} });
		const context = createTestContext(
			{ persistent: {}, configDir: "/nonexistent" },
			{ credentials: async () => ({ accessToken: token }), log: () => {} },
			{ declaresAuth: true },
		);
		return plugin.test?.(context);
	}

	test("answers ok when the account has a channel, asking only for its id", async () => {
		const server = serve();

		expect(await testWith(server.apiBase)).toEqual({ ok: true });
		expect(server.requests.map((r) => [r.path, r.query.get("part")])).toEqual([
			["/channels", "id"],
		]);
	});

	test.each([
		[
			"no channel in the answer",
			() => Response.json({ kind: "youtube#channelListResponse", items: [] }),
		],
		["a 404", () => googleError("channelNotFound")],
	])("answers misconfigured for an account with no channel: %s", async (_, answer) => {
		expect(await testWith(serve([on("/channels", answer)]).apiBase)).toEqual({
			ok: false,
			code: "misconfigured",
			message: noChannel,
		});
	});

	test("answers misconfigured, naming Google's reason, when the API isn't enabled", async () => {
		const server = serve([on("/channels", () => googleError("accessNotConfigured"))]);
		const result = await testWith(server.apiBase);

		expect(result).toMatchObject({ ok: false, code: "misconfigured" });
		expect(result?.ok === false && result.message).toContain("accessNotConfigured");
	});

	test("answers invalid-credentials when Google refuses the token", async () => {
		expect(await testWith(serve().apiBase, "stale")).toMatchObject({
			ok: false,
			code: "invalid-credentials",
		});
	});

	test("answers unreachable, with the quota message, when the quota is used up", async () => {
		const server = serve([on("/channels", () => googleError("quotaExceeded"))]);

		expect(await testWith(server.apiBase)).toEqual({
			ok: false,
			code: "unreachable",
			message: quotaMessage,
		});
	});

	test("answers unreachable when nothing answers", async () => {
		expect(await testWith(await unreachableApiBase())).toMatchObject({
			ok: false,
			code: "unreachable",
		});
	});
});

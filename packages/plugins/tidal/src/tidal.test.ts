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
	type FakeTidal,
	type FakeTidalOptions,
	fakeCountry,
	fakeToken,
	on,
	playlistIds,
	rateLimited,
	startFakeTidal,
	times,
	unreachableApiBase,
} from "../test/fake-tidal.ts";
import { createTidalPlugin } from "./index.ts";
import { appRefused } from "./tidal.ts";
import { rateLimit } from "./tidal-client.ts";

let fake: FakeTidal | undefined;
afterEach(async () => {
	await fake?.stop();
	fake = undefined;
});

function serve(options: FakeTidalOptions = {}): FakeTidal {
	fake = startFakeTidal(options);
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
	server: FakeTidal,
	instance: Record<string, unknown>,
	options: { sleep?: (ms: number) => Promise<void>; token?: string } = {},
): Promise<Read> {
	const plugin: Plugin = createTidalPlugin({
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
	if (songs === undefined) throw new Error("tidal has no inputs handler");
	return { songs, logs, credentialCalls };
}

const lines = (logs: LogEntry[], level: LogEntry["level"]) =>
	logs.filter((entry) => entry.level === level).map((entry) => entry.message);

const pathsOf = (server: FakeTidal) => server.requests.map((request) => request.path);

test("declares the tidal service through oauth2-pkce, with every scope it will use", () => {
	const plugin: Plugin = createTidalPlugin({ apiBase: "http://unused.invalid" });
	expect(plugin.name).toBe("tidal");
	expect(plugin.components).toEqual(expect.arrayContaining(["inputs", "outputs"]));
	expect(plugin.auth).toMatchObject({
		service: "tidal",
		flow: "oauth2-pkce",
		scopes: ["playlists.read", "playlists.write", "collection.read", "search.read", "user.read"],
	});
});

describe("test()", () => {
	async function testWith(apiBase: string, token = fakeToken) {
		const plugin: Plugin = createTidalPlugin({ apiBase, sleep: async () => {} });
		const context = createTestContext(
			{ persistent: {}, configDir: "/nonexistent" },
			{ credentials: async () => ({ accessToken: token }), log: () => {} },
			{ declaresAuth: true },
		);
		return plugin.test?.(context);
	}

	test("answers ok when Tidal knows the token, asking for the user", async () => {
		const server = serve();
		expect(await testWith(server.apiBase)).toEqual({ ok: true });
		expect(pathsOf(server)).toEqual(["/users/me"]);
	});

	test("answers invalid-credentials on a 401", async () => {
		expect(await testWith(serve().apiBase, "stale")).toMatchObject({
			ok: false,
			code: "invalid-credentials",
		});
	});

	test("answers misconfigured on a 403, pointing at the app's scopes", async () => {
		const server = serve({ routes: [on("/users/me", () => new Response("{}", { status: 403 }))] });
		const result = await testWith(server.apiBase);
		expect(result).toMatchObject({ ok: false, code: "misconfigured" });
		expect(result?.ok === false && result.message).toBe(appRefused);
	});

	test("answers unreachable when nothing answers", async () => {
		expect(await testWith(await unreachableApiBase())).toMatchObject({
			ok: false,
			code: "unreachable",
		});
	});

	test("answers misconfigured with the status otherwise", async () => {
		const server = serve({ routes: [on("/users/me", () => new Response("", { status: 500 }))] });
		const result = await testWith(server.apiBase);
		expect(result).toMatchObject({ ok: false, code: "misconfigured" });
		expect(result?.ok === false && result.message).toContain("500");
	});
});

describe("reading chosen playlists", () => {
	test("maps a playlist and its tracks into the song dict, skipping odd items with one warning", async () => {
		const server = serve();
		const { songs, logs } = await readInputs(server, {
			source: "chosen",
			playlists: `https://tidal.com/browse/playlist/${playlistIds.focus}?u`,
		});

		expect(StrictSongDict.safeParse(songs).success).toBe(true);
		expect(songs.playlists).toEqual([
			{
				name: "Focus",
				description: "Deep work & nothing else",
				id: { tidal: playlistIds.focus },
				songs: [
					{
						title: "Midnight City",
						artists: ["M83"],
						album: "Hurry Up, We're Dreaming",
						date: "2011-10-18",
						isrc: "FRZ111100010",
						durationMs: 243_000,
						explicit: false,
						id: { tidal: "3001" },
					},
					{
						title: "Get Lucky (Radio Edit)",
						artists: ["Daft Punk", "Pharrell Williams", "Nile Rodgers"],
						album: "Random Access Memories",
						date: "2013-05-17",
						isrc: "USQX91300108",
						durationMs: 248_000,
						explicit: false,
						id: { tidal: "3002" },
					},
					{
						title: '"Heroes" (2017 Remaster)',
						artists: ["David Bowie"],
						album: '"Heroes"',
						date: "1977-10-14",
						isrc: "USJT11700001",
						durationMs: 371_000,
						explicit: false,
						id: { tidal: "3003" },
					},
					{
						title: "Dreams (Live)",
						artists: ["Fleetwood Mac"],
						album: "Rumours (Live)",
						date: "2023-01-20",
						isrc: "USWB17700045",
						durationMs: 254_500,
						explicit: true,
						id: { tidal: "3004" },
					},
					{
						title: "Library Theme",
						artists: [],
						album: "Library Music",
						explicit: false,
						id: { tidal: "3006" },
					},
				],
			},
		]);
		// One summary for the three odd items, and one line for the playlist read, each with its count.
		const [warning, ...more] = lines(logs, "warn");
		expect(more).toEqual([]);
		expect(warning).toContain("Focus");
		expect(warning).toContain("3");
		expect(
			lines(logs, "info").filter((line) => line.includes("Focus") && line.includes("5")),
		).toHaveLength(1);
	});

	test("asks for the country once, and sends it with the tracks' artists and albums", async () => {
		const server = serve();
		await readInputs(server, { source: "chosen", playlists: playlistIds.focus });
		expect(pathsOf(server)).toEqual([
			"/users/me",
			`/playlists/${playlistIds.focus}`,
			`/playlists/${playlistIds.focus}/relationships/items`,
		]);
		const [, details, items] = server.requests;
		expect(details?.query.get("countryCode")).toBe(fakeCountry);
		expect(items?.query.get("countryCode")).toBe(fakeCountry);
		expect(items?.query.get("include")).toBe("items.tracks:artists,items.tracks:albums");
	});

	test("sends JSON:API requests with the token only in Authorization, never logging it", async () => {
		const server = serve();
		const { logs, credentialCalls } = await readInputs(server, {
			source: "chosen",
			playlists: playlistIds.roadTrip,
		});
		for (const request of server.requests) {
			expect(request.headers.get("Accept")).toBe("application/vnd.api+json");
			expect(request.headers.get("Authorization")).toBe(`Bearer ${fakeToken}`);
			expect(request.url).not.toContain(fakeToken);
		}
		expect(credentialCalls).toBe(server.requests.length);
		expect(JSON.stringify(logs)).not.toContain(fakeToken);
	});

	test("takes tidal.com and listen.tidal.com links and bare ids, in order, reading a duplicate once", async () => {
		const server = serve();
		const { songs } = await readInputs(server, {
			source: "chosen",
			playlists: [
				`https://listen.tidal.com/playlist/${playlistIds.someoneElses}`,
				playlistIds.gym,
				`https://tidal.com/playlist/${playlistIds.someoneElses}/`,
				`https://tidal.com/browse/playlist/${playlistIds.roadTrip}?play=true`,
			].join(", "),
		});
		expect(songs.playlists.map((playlist) => playlist.name)).toEqual([
			"Someone Else's Picks",
			"Gym",
			"Road Trip",
		]);
		expect(songs.playlists[2]?.description).toBeUndefined();
	});

	test("skips a playlist it can't open with a warning naming it and the status, and reads the rest", async () => {
		const server = serve();
		const { songs, logs } = await readInputs(server, {
			source: "chosen",
			playlists: `${playlistIds.forbidden}, ${playlistIds.missing}, ${playlistIds.gym}`,
		});
		expect(songs.playlists.map((playlist) => playlist.name)).toEqual(["Gym"]);
		const warnings = lines(logs, "warn");
		expect(warnings).toHaveLength(2);
		expect(warnings[0]).toContain(playlistIds.forbidden);
		expect(warnings[0]).toContain("403");
		expect(warnings[1]).toContain(playlistIds.missing);
		expect(warnings[1]).toContain("404");
	});
});

describe("reading all my playlists", () => {
	test("merges owned and collaborative playlists by id, in first-seen order, as two requests", async () => {
		const server = serve();
		const { songs } = await readInputs(server, { source: "all" });
		expect(songs.playlists.map((playlist) => playlist.name)).toEqual([
			"Focus",
			"Road Trip",
			"Gym",
			"Shared Mix",
		]);
		const lists = server.requests.filter((request) => request.path === "/playlists");
		expect(lists.map((request) => [...request.query.keys()].sort())).toEqual([
			["countryCode", "filter[owners.id]"],
			["countryCode", "filter[collaborators.id]"],
		]);
		expect(
			lists.map((r) => r.query.get("filter[owners.id]") ?? r.query.get("filter[collaborators.id]")),
		).toEqual(["me", "me"]);
	});

	test("leaves out the playlists exclude names, whatever their case, wildcards allowed", async () => {
		const server = serve();
		const { songs } = await readInputs(server, { source: "all", exclude: "gym, road *" });
		expect(songs.playlists.map((playlist) => playlist.name)).toEqual(["Focus", "Shared Mix"]);
		expect(pathsOf(server)).not.toContain(`/playlists/${playlistIds.gym}/relationships/items`);
	});
});

test("favourite tracks come as one playlist with the chosen name, newest first", async () => {
	const server = serve();
	const { songs } = await readInputs(server, { source: "favourites", name: "loved" });
	expect(songs.playlists).toHaveLength(1);
	expect(songs.playlists[0]?.name).toBe("loved");
	expect(songs.playlists[0]?.id).toBeUndefined();
	expect(songs.playlists[0]?.songs.map((song) => song.id?.tidal)).toEqual(["3001", "3003", "3002"]);
	expect(songs.playlists[0]?.songs[0]?.artists).toEqual(["M83"]);
	const favourites = server.requests.find((request) => request.path.startsWith("/userCollection"));
	expect(favourites?.path).toBe("/userCollectionTracks/me/relationships/items");
	expect(favourites?.query.get("sort")).toBe("-addedAt");
});

describe("paging", () => {
	const focusIds = ["3001", "3002", "3003", "3004", "3006"];

	for (const [cursors, pageSize] of [
		["meta", 2],
		["next-only", 2],
		["meta", 20],
	] as const) {
		test(`reads every page in order by cursor (${cursors}, ${pageSize} a page)`, async () => {
			const server = serve({ cursors, pageSize });
			const { songs } = await readInputs(server, {
				source: "chosen",
				playlists: playlistIds.focus,
			});
			expect(songs.playlists[0]?.songs.map((song) => song.id?.tidal)).toEqual(focusIds);
			const pages = server.requests.filter((r) => r.path.endsWith("/relationships/items"));
			expect(pages).toHaveLength(Math.ceil(8 / pageSize));
			for (const page of pages) {
				expect(page.query.get("include")).toBe("items.tracks:artists,items.tracks:albums");
				expect(page.query.get("countryCode")).toBe(fakeCountry);
			}
			expect(pages.slice(1).every((page) => page.query.has("page[cursor]"))).toBe(true);
		});
	}

	test("pages the playlist lists and favourites too", async () => {
		const server = serve({ pageSize: 2 });
		const all = await readInputs(server, { source: "all" });
		expect(all.songs.playlists).toHaveLength(4);
		const favourites = await readInputs(server, { source: "favourites" });
		expect(favourites.songs.playlists[0]?.songs).toHaveLength(3);
	});

	test("never fetches links.next as an address", async () => {
		// The fake's `links.next` is a path from the host's root, without the API's `/v2`, so a
		// client that followed it would leave the API base.
		const server = serve({ pageSize: 2, cursors: "next-only" });
		await readInputs(server, { source: "chosen", playlists: playlistIds.focus });
		expect(server.requests.every((request) => request.url.startsWith("/v2/"))).toBe(true);
	});
});

describe("errors and rate limits", () => {
	const chosen = { source: "chosen", playlists: playlistIds.roadTrip };
	const items = /\/relationships\/items$/;
	const noWait = { sleep: async () => {} };

	test("a refused token throws, naming no token", async () => {
		const server = serve();
		const error = await readInputs(server, chosen, { token: "stale-secret-token" }).catch(
			(reason: unknown) => reason,
		);
		expect(error).toMatchObject({ code: "invalid-credentials", status: 401 });
		expect(String(error)).not.toContain("stale-secret-token");
	});

	test("a 5xx throws", async () => {
		const server = serve({ routes: [on(items, () => new Response("boom", { status: 502 }))] });
		await expect(readInputs(server, chosen)).rejects.toMatchObject({
			code: "service-error",
			status: 502,
		});
	});

	test("a redirect is refused, and the token never leaves for it", async () => {
		const elsewhere = startFakeTidal();
		try {
			const server = serve({
				routes: [
					on(items, () =>
						Response.redirect(`${elsewhere.apiBase}/playlists/x/relationships/items`, 302),
					),
				],
			});
			await expect(readInputs(server, chosen)).rejects.toMatchObject({ code: "service-error" });
			expect(elsewhere.requests).toEqual([]);
		} finally {
			await elsewhere.stop();
		}
	});

	test("a 429 is waited out for its Retry-After and retried, with an info line each time", async () => {
		const waits: number[] = [];
		const server = serve({ routes: [times(2, items, () => rateLimited(7))] });
		const { songs, logs } = await readInputs(server, chosen, {
			sleep: async (ms) => void waits.push(ms),
		});
		expect(songs.playlists[0]?.songs).toHaveLength(2);
		expect(waits).toEqual([7000, 7000]);
		// Two waits, then the one line for the playlist read.
		expect(lines(logs, "info")).toHaveLength(3);
	});

	test("a 429 without a readable Retry-After waits the default", async () => {
		const waits: number[] = [];
		const server = serve({
			routes: [
				times(1, items, () => rateLimited()),
				times(1, items, () => {
					const response = rateLimited();
					response.headers.set("Retry-After", "soon");
					return response;
				}),
			],
		});
		await readInputs(server, chosen, { sleep: async (ms) => void waits.push(ms) });
		expect(waits).toEqual([rateLimit.defaultWaitMs, rateLimit.defaultWaitMs]);
	});

	test("a 429 past the retries allowed for one request throws", async () => {
		const server = serve({
			routes: [times(rateLimit.retriesPerRequest + 1, items, () => rateLimited(1))],
		});
		await expect(readInputs(server, chosen, noWait)).rejects.toMatchObject({
			code: "rate-limited",
		});
	});

	test("waits add up over a call, and one that would pass the allowance throws unwaited", async () => {
		const first = rateLimit.totalWaitMs / 1000 - 20;
		const waits: number[] = [];
		const server = serve({
			routes: [
				times(1, "/users/me", () => rateLimited(first)),
				times(1, `/playlists/${playlistIds.roadTrip}`, () => rateLimited(30)),
			],
		});
		const outcome = readInputs(server, chosen, { sleep: async (ms) => void waits.push(ms) });
		await expect(outcome).rejects.toMatchObject({ code: "rate-limited" });
		expect(waits).toEqual([first * 1000]);
	});
});

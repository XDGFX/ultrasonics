import { afterEach, describe, expect, test } from "bun:test";
import { match } from "@ultrasonics/matcher";
import {
	createRunContext,
	type LogEntry,
	type Playlist,
	type PlaylistInput,
	type Plugin,
	RunPayload,
	Song,
	SongDict,
	type SongInput,
} from "@ultrasonics/plugin-sdk";
import {
	type FakeLastfm,
	fakeApiKey,
	lastfmError,
	type Route,
	rateLimited,
	similarTo,
	similarTrack,
	startFakeLastfm,
	times,
	unknownTrack,
	unreachableApiBase,
} from "../test/fake-lastfm.ts";
import { createLastfmPlugin } from "./index.ts";
import { LastfmError, rateLimit, reenterKey } from "./lastfm-client.ts";
import { requestCeiling } from "./similar-tracks.ts";

let fake: FakeLastfm | undefined;
afterEach(async () => {
	await fake?.stop();
	fake = undefined;
});

function serve(...routes: Route[]): FakeLastfm {
	fake = startFakeLastfm({ routes });
	return fake;
}

/** A clock that only `sleep` moves, so pacing and waits are measured, not slept. */
function fakeClock() {
	let time = Date.UTC(2026, 11, 6, 12);
	const sleeps: number[] = [];
	return {
		sleeps,
		now: () => time,
		sleep: async (ms: number) => {
			sleeps.push(ms);
			time += ms;
		},
	};
}

interface Options {
	apiKey?: string;
	clock?: ReturnType<typeof fakeClock>;
}

/** Runs the `modifiers` handler on `playlists` through the SDK harness, as the runner would. */
async function findSimilar(
	apiBase: string,
	playlists: PlaylistInput[],
	settings: Record<string, unknown> = {},
	options: Options = {},
): Promise<{ playlists: Playlist[]; logs: LogEntry[] }> {
	const clock = options.clock ?? fakeClock();
	const plugin: Plugin = createLastfmPlugin({ apiBase, sleep: clock.sleep, now: clock.now });
	const logs: LogEntry[] = [];
	const payload = RunPayload.parse({
		component: "modifiers",
		appletId: "applet",
		runId: "run",
		deadlineMs: Date.now() + 60_000,
		configDir: "/nonexistent",
		persistent: {},
		instance: plugin.instanceSettings.modifiers?.parse(settings),
		songs: { playlists },
	});
	const context = createRunContext(
		payload,
		{
			credentials: async () => ({ apiKey: options.apiKey ?? fakeApiKey }),
			log: (entry) => logs.push(entry),
		},
		{ declaresAuth: true },
	);
	const songs = await plugin.run.modifiers?.(context);
	if (songs === undefined) throw new Error("lastfm has no modifiers handler");
	return { playlists: SongDict.parse(songs).playlists, logs };
}

/** The `track.getSimilar` requests the fake received. */
const asked = (server: FakeLastfm) =>
	server.requests.filter((request) => request.method === "track.getsimilar");

const believe: SongInput = { title: "Believe", artists: ["Cher"], durationMs: 239_000 };

describe("a playlist of similar songs", () => {
	test("asks track.getSimilar about a song and emits what comes back under a new name, with no id", async () => {
		const server = serve();
		const { playlists } = await findSimilar(server.apiBase, [
			{ name: "Gym", description: "Mine", id: { spotify: "gym" }, songs: [believe] },
		]);

		expect(asked(server).map((request) => Object.fromEntries(request.query))).toEqual([
			{
				method: "track.getSimilar",
				artist: "Cher",
				track: "Believe",
				autocorrect: "1",
				limit: "50",
				api_key: fakeApiKey,
				format: "json",
			},
		]);
		expect(playlists).toEqual([
			{
				name: "Gym (similar)",
				description: 'Similar songs from Last.fm, based on "Gym".',
				id: {},
				songs: [
					{ title: "Ray of Light", artists: ["Madonna"], id: {} },
					{ title: "Frozen", artists: ["Madonna"], durationMs: 372_000, id: {} },
					{ title: "Strong Enough", artists: ["Cher"], id: {} },
				],
			},
		]);
	});
});

/** `count` songs by Cher, titled `Song 0` onwards. */
const numbered = (count: number): SongInput[] =>
	Array.from({ length: count }, (_, index) => ({ title: `Song ${index}`, artists: ["Cher"] }));

const untagged: SongInput = { title: "Untagged", artists: [] };
const unknownSong: SongInput = { title: unknownTrack.title, artists: [unknownTrack.artist] };

const tracksAsked = (server: FakeLastfm) =>
	asked(server).map((request) => request.query.get("track"));

describe("choosing the songs to ask about", () => {
	test("a playlist longer than `seeds` is asked about that many songs, evenly spaced", async () => {
		const server = serve();
		await findSimilar(server.apiBase, [{ name: "Gym", songs: numbered(10) }], { seeds: 4 });

		expect(tracksAsked(server)).toEqual(["Song 0", "Song 2", "Song 5", "Song 7"]);
	});

	test("a playlist no longer than `seeds` is asked about every song, by its first artist", async () => {
		const server = serve();
		const duet: SongInput = { title: "Ghosts 'n' Stuff", artists: ["deadmau5", "Rob Swire"] };
		await findSimilar(server.apiBase, [{ name: "Gym", songs: [believe, duet] }], { seeds: 2 });

		expect(asked(server).map((request) => request.query.get("artist"))).toEqual([
			"Cher",
			"deadmau5",
		]);
	});

	test("a song with no artist is never asked about, and has no place in the spacing", async () => {
		const server = serve();
		const songs = numbered(4).flatMap((song, index) => (index < 2 ? [untagged, song] : [song]));
		await findSimilar(server.apiBase, [{ name: "Gym", songs }], { seeds: 2 });

		expect(tracksAsked(server)).toEqual(["Song 0", "Song 2"]);
	});

	test("the same artist and title is asked about once a run, whatever its case and however many playlists hold it", async () => {
		const server = serve();
		const shouted: SongInput = { title: "BELIEVE", artists: ["cher"] };
		const { playlists } = await findSimilar(server.apiBase, [
			{ name: "Gym", songs: [believe] },
			{ name: "Running", songs: [shouted, ...numbered(1)] },
		]);

		expect(tracksAsked(server)).toEqual(["Believe", "Song 0"]);
		expect(playlists.map((playlist) => playlist.name)).toEqual([
			"Gym (similar)",
			"Running (similar)",
		]);
	});
});

// Similar tracks no two of which the matcher could take for one song.
const rayOfLight = (match: unknown) => similarTrack("Madonna", "Ray of Light", match);
const blueMonday = (match: unknown) => similarTrack("New Order", "Blue Monday", match);
const strobe = (match: unknown) => similarTrack("deadmau5", "Strobe", match);
const midnightCity = (match: unknown) => similarTrack("M83", "Midnight City", match);
const hoppipolla = (match: unknown) => similarTrack("Sigur Rós", "Hoppípolla", match);

const titles = (playlist: Playlist | undefined) => playlist?.songs.map((song) => song.title);

describe("ranking", () => {
	test("a track several songs lead to ranks above one a single song leads to, by the sum of match", async () => {
		const server = serve(
			similarTo("Song 0", [rayOfLight(0.6), blueMonday(0.5)]),
			similarTo("Song 1", [strobe(0.7), blueMonday(0.4)]),
		);
		const { playlists } = await findSimilar(server.apiBase, [{ name: "Gym", songs: numbered(2) }]);

		expect(titles(playlists[0])).toEqual(["Blue Monday", "Strobe", "Ray of Light"]);
	});

	test("tracks that tie keep the order they were first seen in: playlist order, then Last.fm's", async () => {
		const server = serve(
			similarTo("Song 0", [rayOfLight(0.5), blueMonday(0.5)]),
			similarTo("Song 1", [strobe(0.5), midnightCity(0.9)]),
		);
		const { playlists } = await findSimilar(server.apiBase, [{ name: "Gym", songs: numbered(2) }]);

		expect(titles(playlists[0])).toEqual([
			"Midnight City",
			"Ray of Light",
			"Blue Monday",
			"Strobe",
		]);
	});

	test("reads match as a number or a numeric string, and anything else as 0", async () => {
		const server = serve(
			similarTo("Song 0", [
				rayOfLight("high"),
				blueMonday("10.95"),
				strobe(12),
				midnightCity(null),
				hoppipolla("11.5"),
			]),
		);
		const { playlists } = await findSimilar(server.apiBase, [{ name: "Gym", songs: numbered(1) }]);

		expect(titles(playlists[0])).toEqual([
			"Strobe",
			"Hoppípolla",
			"Blue Monday",
			"Ray of Light",
			"Midnight City",
		]);
	});

	test("a song the playlist holds twice counts once", async () => {
		const server = serve(
			similarTo("Song 0", [rayOfLight(0.4)]),
			similarTo("Song 1", [blueMonday(0.5)]),
		);
		const [first, second] = numbered(2);
		const songs = first && second ? [first, first, second] : [];
		const { playlists } = await findSimilar(server.apiBase, [{ name: "Gym", songs }]);

		expect(titles(playlists[0])).toEqual(["Blue Monday", "Ray of Light"]);
	});

	test("a song the playlist holds twice takes one place in the spacing, not two", async () => {
		const server = serve();
		const [first, ...rest] = numbered(3);
		const songs = first ? [first, first, first, ...rest] : [];
		await findSimilar(server.apiBase, [{ name: "Gym", songs }], { seeds: 2 });

		expect(tracksAsked(server)).toEqual(["Song 0", "Song 1"]);
	});
});

describe("reading an answer", () => {
	test("a lone track arrives as an object, not a list of one", async () => {
		const server = serve(similarTo("Song 0", strobe("1")));
		const { playlists } = await findSimilar(server.apiBase, [{ name: "Gym", songs: numbered(1) }]);

		expect(titles(playlists[0])).toEqual(["Strobe"]);
	});

	test("an answer with no tracks adds nothing, and the other songs' answers still count", async () => {
		const server = serve(
			similarTo("Song 0", undefined),
			similarTo("Song 1", []),
			similarTo("Song 2", [strobe(1)]),
		);
		const { playlists } = await findSimilar(server.apiBase, [{ name: "Gym", songs: numbered(3) }]);

		expect(titles(playlists[0])).toEqual(["Strobe"]);
	});

	test("a track with no title or no artist is skipped", async () => {
		const server = serve(
			similarTo("Song 0", [
				similarTrack("Madonna", " ", 3),
				similarTrack("", "Frozen", 2),
				strobe(1),
			]),
		);
		const { playlists } = await findSimilar(server.apiBase, [{ name: "Gym", songs: numbered(1) }]);

		expect(titles(playlists[0])).toEqual(["Strobe"]);
	});

	test("carries a length given in whole seconds, as a string or a number, and none when it is 0", async () => {
		const server = serve(
			similarTo("Song 0", [
				similarTrack("deadmau5", "Strobe", 3, "637"),
				similarTrack("M83", "Midnight City", 2, 243),
				similarTrack("New Order", "Blue Monday", 1, "0"),
			]),
		);
		const { playlists } = await findSimilar(server.apiBase, [{ name: "Gym", songs: numbered(1) }]);

		expect(playlists[0]?.songs.map((song) => song.durationMs)).toEqual([
			637_000,
			243_000,
			undefined,
		]);
	});
});

describe("what the new playlist holds", () => {
	test("a similar track the source playlist holds is left out, though it was not asked about", async () => {
		const server = serve(
			similarTo("Song 0", [similarTrack("deadmau5", "Strobe", 2, "637"), blueMonday(1)]),
		);
		const held: SongInput = { title: "Strobe", artists: ["deadmau5"], durationMs: 637_000 };
		const { playlists } = await findSimilar(
			server.apiBase,
			[{ name: "Gym", songs: [...numbered(1), held] }],
			{ seeds: 1 },
		);

		expect(tracksAsked(server)).toEqual(["Song 0"]);
		expect(titles(playlists[0])).toEqual(["Blue Monday"]);
	});

	test("two of Last.fm's entries for one song are kept once, as the higher ranked", async () => {
		const original = similarTrack("David Bowie", "Heroes", 2, "371");
		const remaster = similarTrack("David Bowie", "Heroes - 2017 Remaster", 3, "371");
		const asSong = (track: Record<string, unknown>) =>
			Song.parse({ title: track.name, artists: ["David Bowie"], durationMs: 371_000 });
		expect(match(asSong(original), asSong(remaster)).matched).toBe(true);

		const server = serve(similarTo("Song 0", [original, remaster, blueMonday(1)]));
		const { playlists } = await findSimilar(server.apiBase, [{ name: "Gym", songs: numbered(1) }]);

		expect(titles(playlists[0])).toEqual(["Heroes - 2017 Remaster", "Blue Monday"]);
	});

	test("takes the `count` highest ranked tracks the playlist doesn't hold", async () => {
		const server = serve(
			similarTo("Song 0", [
				similarTrack("deadmau5", "Strobe", 4, "637"),
				blueMonday(3),
				midnightCity(2),
				hoppipolla(1),
			]),
		);
		const held: SongInput = { title: "Strobe", artists: ["deadmau5"], durationMs: 637_000 };
		const { playlists } = await findSimilar(
			server.apiBase,
			[{ name: "Gym", songs: [...numbered(1), held] }],
			{ count: 2, seeds: 1 },
		);

		expect(titles(playlists[0])).toEqual(["Blue Monday", "Midnight City"]);
	});

	test("with keepOriginals, the source's songs come first as they were, then the similar ones", async () => {
		const server = serve(similarTo("Believe", [blueMonday(2), strobe(1)]));
		const sourceSongs: SongInput[] = [
			{ ...believe, album: "Believe", isrc: "GBAHT9803002", id: { spotify: "believe" } },
			untagged,
		];
		const { playlists } = await findSimilar(
			server.apiBase,
			[{ name: "Gym", id: { spotify: "gym" }, songs: sourceSongs }],
			{ keepOriginals: true },
		);

		expect(playlists[0]?.id).toEqual({});
		expect(playlists[0]?.songs).toEqual([
			...sourceSongs.map((song) => Song.parse(song)),
			{ title: "Blue Monday", artists: ["New Order"], id: {} },
			{ title: "Strobe", artists: ["deadmau5"], id: {} },
		]);
	});
});

describe("the new playlist's name", () => {
	test.each([
		["* (similar)", "Gym (similar)"],
		["Like * but new", "Like Gym but new"],
		["new: *", "new: Gym"],
		["Discoveries", "Discoveries"],
	])("the name %p makes %p from Gym", async (name, expected) => {
		const server = serve();
		const { playlists } = await findSimilar(server.apiBase, [{ name: "Gym", songs: [believe] }], {
			name,
		});

		expect(playlists.map((playlist) => playlist.name)).toEqual([expected]);
	});

	test("the source's name goes in as it is written", async () => {
		const server = serve();
		const { playlists } = await findSimilar(server.apiBase, [
			{ name: "Cash $& Carry $1", songs: [believe] },
		]);

		expect(playlists[0]?.name).toBe("Cash $& Carry $1 (similar)");
		expect(playlists[0]?.description).toBe(
			'Similar songs from Last.fm, based on "Cash $& Carry $1".',
		);
	});

	test("two sources that give one name come out as two playlists", async () => {
		const server = serve(similarTo("Song 0", [strobe(1)]), similarTo("Believe", [blueMonday(1)]));
		const { playlists } = await findSimilar(
			server.apiBase,
			[
				{ name: "Gym", songs: numbered(1) },
				{ name: "Running", songs: [believe] },
			],
			{ name: "Discoveries" },
		);

		expect(playlists.map((playlist) => [playlist.name, titles(playlist)])).toEqual([
			["Discoveries", ["Strobe"]],
			["Discoveries", ["Blue Monday"]],
		]);
	});
});

const lines = (logs: LogEntry[], level: LogEntry["level"]) =>
	logs.filter((entry) => entry.level === level).map((entry) => entry.message);

/** A log line that names each of `values` in order, whatever the words between them. */
const naming = (...values: (string | number)[]) =>
	expect.stringMatching(
		new RegExp(
			values
				.map((value) =>
					typeof value === "number"
						? `\\b${value}\\b`
						: `"${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`,
				)
				.join('[^\\d"]*'),
		),
	);

describe("playlists left out", () => {
	test.each([
		["* (similar)", "Gym (similar)"],
		["* (similar)", "gym (SIMILAR)"],
		["Like * but new", "like Gym BUT NEW"],
		["Discoveries", "discoveries"],
	])(
		"with the name %p, a playlist called %p is one an earlier run made: left out, and not asked about",
		async (name, earlier) => {
			const server = serve();
			const { playlists, logs } = await findSimilar(
				server.apiBase,
				[
					{ name: earlier, songs: [believe] },
					{ name: "Running", songs: numbered(1) },
				],
				{ name },
			);

			expect(tracksAsked(server)).toEqual(["Song 0"]);
			expect(playlists).toHaveLength(1);
			// No other line can name it: the playlist that was made came from "Running".
			expect(lines(logs, "info")).toContainEqual(naming(earlier));
			expect(lines(logs, "warn")).toEqual([]);
		},
	);

	test.each([
		["Like * but new", "Like new"],
		["ab*ba", "aba"],
		["Discoveries", "Discoveries 2"],
	])(
		"with the name %p, a playlist called %p is not taken for an earlier run's",
		async (name, source) => {
			const server = serve();
			const { playlists } = await findSimilar(
				server.apiBase,
				[{ name: source, songs: [believe] }],
				{
					name,
				},
			);

			expect(playlists).toHaveLength(1);
		},
	);

	test("a playlist with no song that has an artist is left out, and nothing is asked", async () => {
		const server = serve();
		const { playlists, logs } = await findSimilar(server.apiBase, [
			{ name: "Nothing yet", songs: [] },
			{ name: "Tapes", songs: [untagged] },
		]);

		expect(playlists).toEqual([]);
		expect(asked(server)).toEqual([]);
		expect(lines(logs, "info")).toEqual(
			expect.arrayContaining([naming("Nothing yet"), naming("Tapes")]),
		);
		expect(lines(logs, "warn")).toEqual([]);
	});

	test("a playlist that gained no similar song is left out with a warning, even with keepOriginals", async () => {
		const server = serve(similarTo("Believe", [similarTrack("Cher", "Believe", 1, "239")]));
		const { playlists, logs } = await findSimilar(
			server.apiBase,
			[{ name: "Gym", songs: [believe] }],
			{ keepOriginals: true },
		);

		expect(playlists).toEqual([]);
		expect(lines(logs, "warn")).toEqual([naming("Gym")]);
	});
});

describe("what a run logs", () => {
	test("one line for each playlist made, with its names and counts, and one for the run's requests", async () => {
		const held: SongInput = { title: "Strobe", artists: ["deadmau5"], durationMs: 637_000 };
		const server = serve(
			similarTo("Song 0", [
				similarTrack("deadmau5", "Strobe", 3, "637"),
				blueMonday(2),
				midnightCity(1),
			]),
			// The remaster is the same song as the entry above it, which is not a song the playlist held.
			similarTo("Song 1", [
				hoppipolla(1),
				similarTrack("David Bowie", "Heroes", 0.5, "371"),
				similarTrack("David Bowie", "Heroes - 2017 Remaster", 0.4, "371"),
			]),
			similarTo("Strobe", []),
			(request) =>
				request.query.get("track") === "Song 2"
					? lastfmError("error-6-track-not-found.json", 404)
					: undefined,
		);
		const { playlists, logs } = await findSimilar(server.apiBase, [
			{ name: "Gym", songs: [...numbered(3), unknownSong, held] },
		]);

		expect(titles(playlists[0])).toEqual(["Blue Monday", "Midnight City", "Hoppípolla", "Heroes"]);
		// 5 songs asked about, 2 unknown, 4 similar songs added, 1 dropped; then the run's 5 requests.
		expect(lines(logs, "info")).toEqual([naming("Gym (similar)", "Gym", 5, 2, 4, 1), naming(5)]);
		expect(lines(logs, "warn")).toEqual([]);
		expect(lines(logs, "debug")).toEqual([naming("Song 2"), naming(unknownTrack.title)]);
	});
});

/** The error a run fails with. */
async function failure(...args: Parameters<typeof findSimilar>): Promise<LastfmError> {
	const error = await findSimilar(...args).then(
		() => undefined,
		(thrown: unknown) => thrown,
	);
	if (!(error instanceof LastfmError)) throw new Error(`expected a LastfmError, got ${error}`);
	return error;
}

describe("Last.fm's errors", () => {
	test("a song Last.fm doesn't know is asked about once, and the run goes on without it", async () => {
		const server = serve(similarTo("Song 0", [strobe(1)]));
		const { playlists } = await findSimilar(server.apiBase, [
			{ name: "Lost", songs: [unknownSong] },
			{ name: "Gym", songs: [unknownSong, ...numbered(1)] },
		]);

		expect(tracksAsked(server)).toEqual([unknownTrack.title, "Song 0"]);
		expect(playlists.map((playlist) => [playlist.name, titles(playlist)])).toEqual([
			["Gym (similar)", ["Strobe"]],
		]);
	});

	test("a refused key fails the run, though earlier songs were answered, and asks for the key again", async () => {
		const server = serve((request) =>
			request.query.get("track") === "Song 1"
				? lastfmError("error-10-invalid-key.json", 403)
				: undefined,
		);
		const error = await failure(server.apiBase, [{ name: "Gym", songs: numbered(3) }]);

		expect(error.code).toBe("key-refused");
		expect(error.message).toContain(reenterKey);
		expect(tracksAsked(server)).toEqual(["Song 0", "Song 1"]);
	});

	test("error 29 is waited out, and the song asked about again", async () => {
		const clock = fakeClock();
		const server = serve(times(2, "track.getSimilar", rateLimited));
		const { playlists } = await findSimilar(
			server.apiBase,
			[{ name: "Gym", songs: [believe] }],
			{},
			{ clock },
		);

		expect(playlists).toHaveLength(1);
		expect(clock.sleeps.filter((ms) => ms === rateLimit.waitMs)).toHaveLength(2);
	});

	test("no answer at all fails the run as unreachable", async () => {
		const error = await failure(await unreachableApiBase(), [{ name: "Gym", songs: [believe] }]);

		expect(error.code).toBe("unreachable");
	});
});

describe("the request budget", () => {
	test("asks Last.fm no more than once a second", async () => {
		const clock = fakeClock();
		const startedAtEach: number[] = [];
		const server = serve(() => {
			startedAtEach.push(clock.now());
			return undefined;
		});
		await findSimilar(server.apiBase, [{ name: "Gym", songs: numbered(4) }], {}, { clock });

		expect(startedAtEach).toHaveLength(4);
		const gaps = startedAtEach.slice(1).map((at, index) => at - (startedAtEach[index] ?? 0));
		expect(gaps).toEqual([1_000, 1_000, 1_000]);
	});

	test("stops asking at the run's ceiling, builds from what was answered, and warns once with the songs left out", async () => {
		const server = serve();
		// The last of these playlists holds ten songs under the ceiling and twenty past it.
		const songs = numbered(requestCeiling + 20);
		const mixes = Array.from({ length: Math.ceil(songs.length / 30) }, (_, index) => ({
			name: `Mix ${index}`,
			songs: songs.slice(index * 30, index * 30 + 30),
		}));
		const cut = mixes.length - 1;
		const { playlists, logs } = await findSimilar(
			server.apiBase,
			[
				...mixes,
				{ name: "Late", songs: [{ title: "Unasked", artists: ["Cher"] }] },
				{ name: "Again", songs: numbered(1) },
			],
			{ seeds: 30 },
		);

		expect(asked(server)).toHaveLength(requestCeiling);
		expect(playlists.map((playlist) => playlist.name)).toEqual([
			...mixes.map((mix) => `${mix.name} (similar)`),
			"Again (similar)",
		]);
		expect(lines(logs, "info")).toContainEqual(naming(`Mix ${cut} (similar)`, `Mix ${cut}`, 10));
		expect(lines(logs, "warn")).toEqual([naming("Late"), naming(requestCeiling, 21)]);
	});
});

describe("the key", () => {
	test("appears in no log line or error, whatever happens", async () => {
		const outcomes: string[] = [];
		const record = async (apiBase: string, songs: SongInput[]) => {
			try {
				const { logs } = await findSimilar(apiBase, [{ name: "Gym", songs }]);
				outcomes.push(...logs.map((entry) => entry.message));
			} catch (error) {
				outcomes.push(String(error), (error as Error).stack ?? "");
			}
		};
		const server = serve(times(1, "track.getSimilar", rateLimited));
		await record(server.apiBase, [believe, unknownSong]);
		await record(await unreachableApiBase(), [believe]);

		expect(outcomes.length).toBeGreaterThan(4);
		for (const outcome of outcomes) expect(outcome).not.toContain(fakeApiKey);
	});
});

describe("the plugin", () => {
	test("is an input and a modifier, working on songs and on playlists", () => {
		const plugin = createLastfmPlugin({ apiBase: "http://127.0.0.1:1/" });

		expect(plugin.components).toEqual(["inputs", "modifiers"]);
		expect(plugin.mode).toEqual(["songs", "playlists"]);
	});
});

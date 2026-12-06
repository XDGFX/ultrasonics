import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SongInput } from "@ultrasonics/plugin-sdk";
import { fakeApiKey, similarTo, similarTrack, unknownTrack } from "../test/fake-lastfm.ts";
import {
	asked,
	cleanUp,
	fakeClock,
	findSimilar,
	lines,
	naming,
	numbered,
	serve,
	tempConfigDir,
	tracksAsked,
} from "../test/modifier-run.ts";
import { answerLifetimeMs, cacheCapacity, cacheFile, SimilarCache } from "./similar-cache.ts";
import { requestCeiling } from "./similar-tracks.ts";
import { trackKey } from "./track.ts";

afterEach(cleanUp);

const unknownSong: SongInput = { title: unknownTrack.title, artists: [unknownTrack.artist] };

describe("answers kept between runs", () => {
	test("a second run over the same playlist asks Last.fm nothing and gives the same playlists", async () => {
		const server = serve(
			similarTo("Song 0", [similarTrack("New Order", "Blue Monday", "0.5", "449")]),
			similarTo("Song 1", [similarTrack("M83", "Midnight City", 0.9), { name: "Blue Monday" }]),
		);
		const configDir = tempConfigDir();
		const gym = [{ name: "Gym", songs: numbered(2) }];

		const first = await findSimilar(server.apiBase, gym, {}, { configDir });
		expect(asked(server)).toHaveLength(2);
		const second = await findSimilar(server.apiBase, gym, {}, { configDir });

		expect(asked(server)).toHaveLength(2);
		expect(second.playlists).toEqual(first.playlists);
		expect(second.playlists[0]?.songs).toEqual([
			{ title: "Midnight City", artists: ["M83"], id: {} },
			{ title: "Blue Monday", artists: ["New Order"], durationMs: 449_000, id: {} },
		]);
	});

	test("a song Last.fm doesn't know is remembered as unknown, and named again without a request", async () => {
		const server = serve();
		const configDir = tempConfigDir();
		const gym = [{ name: "Gym", songs: [unknownSong, ...numbered(1)] }];

		await findSimilar(server.apiBase, gym, {}, { configDir });
		const { playlists, logs } = await findSimilar(server.apiBase, gym, {}, { configDir });

		expect(asked(server)).toHaveLength(2);
		expect(playlists.map((playlist) => playlist.name)).toEqual(["Gym (similar)"]);
		expect(lines(logs, "debug")).toEqual([naming(unknownTrack.title)]);
	});

	test("each playlist's line says how many of its songs the cache answered", async () => {
		const server = serve();
		const configDir = tempConfigDir();

		await findSimilar(server.apiBase, [{ name: "Gym", songs: numbered(2) }], {}, { configDir });
		const { logs } = await findSimilar(
			server.apiBase,
			[
				{ name: "Gym", songs: numbered(3) },
				// "Song 2" was asked about for Gym in this run, so the cache didn't answer it.
				{ name: "Run", songs: numbered(3).slice(1) },
			],
			{},
			{ configDir },
		);

		expect(tracksAsked(server)).toEqual(["Song 0", "Song 1", "Song 2"]);
		// Asked about, from the cache, unknown.
		expect(lines(logs, "info")).toEqual([
			naming("Gym (similar)", "Gym", 3, 2, 0),
			naming("Run (similar)", "Run", 2, 1, 0),
			naming(1),
		]);
	});
});

describe("how long an answer is kept", () => {
	test("an answer is served until it is older than its lifetime, then dropped when the cache opens and asked for again", async () => {
		const server = serve();
		const options = { configDir: tempConfigDir(), clock: fakeClock() };
		const gym = [{ name: "Gym", songs: numbered(1) }];
		const other = [{ name: "Other", songs: [{ title: "Elsewhere", artists: ["Cher"] }] }];

		await findSimilar(server.apiBase, gym, {}, options);
		options.clock.advance(answerLifetimeMs);
		const onTheDay = await findSimilar(server.apiBase, gym, {}, options);
		expect(tracksAsked(server)).toEqual(["Song 0"]);
		expect(lines(onTheDay.logs, "debug")).toEqual([]);

		options.clock.advance(1);
		// A run that doesn't hold the song drops its answer all the same.
		const after = await findSimilar(server.apiBase, other, {}, options);
		expect(lines(after.logs, "debug")).toEqual([naming(1)]);
		await findSimilar(server.apiBase, gym, {}, options);
		await findSimilar(server.apiBase, gym, {}, options);
		expect(tracksAsked(server)).toEqual(["Song 0", "Elsewhere", "Song 0"]);
	});
});

describe("the request ceiling", () => {
	test("an answer from the cache doesn't count towards it, so a playlist too large for one run completes on the next", async () => {
		const server = serve();
		const configDir = tempConfigDir();
		// Playlists of fifty seeds each, holding 50 songs more than one run may ask about.
		const seeds = 50;
		const total = requestCeiling + seeds;
		const many = Array.from({ length: total / seeds }, (_, index) => ({
			name: `Mix ${index}`,
			songs: numbered(total).slice(index * seeds, (index + 1) * seeds),
		}));

		const first = await findSimilar(server.apiBase, many, { seeds }, { configDir });
		expect(asked(server)).toHaveLength(requestCeiling);
		expect(lines(first.logs, "warn")).toEqual([
			naming(`Mix ${many.length - 1}`),
			naming(requestCeiling, seeds),
		]);

		const second = await findSimilar(server.apiBase, many, { seeds }, { configDir });
		expect(asked(server)).toHaveLength(total);
		expect(new Set(tracksAsked(server)).size).toBe(total);
		expect(lines(second.logs, "warn")).toEqual([]);
		expect(second.playlists).toHaveLength(many.length);
	});
});

describe("a cache that can't serve", () => {
	const gym = [{ name: "Gym", songs: numbered(1) }];

	test("a file that isn't SQLite is deleted and rebuilt with a warning, and the run goes on", async () => {
		const server = serve();
		const configDir = tempConfigDir();
		writeFileSync(join(configDir, cacheFile), "not a database at all, but long enough to be read");

		const { playlists, logs } = await findSimilar(server.apiBase, gym, {}, { configDir });
		expect(playlists.map((playlist) => playlist.name)).toEqual(["Gym (similar)"]);
		expect(lines(logs, "warn")).toHaveLength(1);

		await findSimilar(server.apiBase, gym, {}, { configDir });
		expect(asked(server)).toHaveLength(1);
	});

	test("a file from another layout version is rebuilt with a warning, and none of its rows is served", async () => {
		const server = serve();
		const configDir = tempConfigDir();
		const clock = fakeClock();
		const old = new Database(join(configDir, cacheFile));
		old.run(
			"CREATE TABLE answers (seed TEXT PRIMARY KEY, fetched_at INTEGER NOT NULL, tracks TEXT)",
		);
		old.run("INSERT INTO answers VALUES (?, ?, NULL)", [trackKey("Cher", "Song 0"), clock.now()]);
		old.run("PRAGMA user_version = 99");
		old.close();

		const { playlists, logs } = await findSimilar(server.apiBase, gym, {}, { configDir, clock });
		expect(asked(server)).toHaveLength(1);
		expect(playlists.map((playlist) => playlist.name)).toEqual(["Gym (similar)"]);
		expect(lines(logs, "warn")).toHaveLength(1);
	});

	test("a file that fails once open costs requests, not the run, and is warned of once", () => {
		const configDir = tempConfigDir();
		const warnings: string[] = [];
		const log = {
			debug() {},
			info() {},
			warn: (message: string) => warnings.push(message),
			error() {},
		};
		const cache = SimilarCache.open(configDir, fakeClock().now, log);
		const other = new Database(join(configDir, cacheFile));
		other.run("DROP TABLE answers");
		other.close();

		expect(cache.get(trackKey("Cher", "Song 0"))).toBeUndefined();
		cache.put(trackKey("Cher", "Song 0"), "unknown");
		cache.close();
		expect(warnings).toHaveLength(1);
	});

	test("a file that can't be opened at all leaves the run without a cache, and warns", async () => {
		const server = serve();
		const configDir = tempConfigDir();
		mkdirSync(join(configDir, cacheFile));

		const { playlists, logs } = await findSimilar(server.apiBase, gym, {}, { configDir });
		expect(playlists.map((playlist) => playlist.name)).toEqual(["Gym (similar)"]);
		expect(lines(logs, "warn")).toHaveLength(1);
	});
});

describe("what the file holds", () => {
	test("never the API key, a URL or an image", async () => {
		const server = serve();
		const configDir = tempConfigDir();

		await findSimilar(server.apiBase, [{ name: "Gym", songs: numbered(2) }], {}, { configDir });

		const written = readdirSync(configDir)
			.map((file) => readFileSync(join(configDir, file)).toString("latin1"))
			.join("");
		expect(written).toContain("Ray of Light");
		expect(written).not.toContain(fakeApiKey);
		expect(written).not.toContain("http");
		expect(written).not.toContain(".png");
	});

	test("at most its capacity of seeds, the oldest dropped first", () => {
		const configDir = tempConfigDir();
		const clock = fakeClock();
		const log = { debug() {}, info() {}, warn() {}, error() {} };
		const seed = (index: number) => trackKey("Cher", `Song ${index}`);

		const filling = SimilarCache.open(configDir, clock.now, log);
		for (let index = 0; index <= cacheCapacity; index += 1) {
			filling.put(seed(index), "unknown");
			clock.advance(1);
		}
		filling.close();

		const cache = SimilarCache.open(configDir, clock.now, log);
		expect(cache.get(seed(0))).toBeUndefined();
		expect(cache.get(seed(1))).toBe("unknown");
		expect(cache.get(seed(cacheCapacity))).toBe("unknown");
		cache.close();
	});
});

describe("two runs at once", () => {
	test("on one configDir both finish with the playlists each would make alone", async () => {
		const server = serve(
			similarTo("Song 0", [similarTrack("New Order", "Blue Monday", 0.5)]),
			similarTo("Song 1", [similarTrack("M83", "Midnight City", 0.9)]),
		);
		const configDir = tempConfigDir();
		const gym = [{ name: "Gym", songs: numbered(1) }];
		const run = [{ name: "Run", songs: numbered(2).slice(1) }];

		const [first, second] = await Promise.all([
			findSimilar(server.apiBase, gym, {}, { configDir }),
			findSimilar(server.apiBase, run, {}, { configDir }),
		]);

		expect(first.playlists[0]?.songs.map((song) => song.title)).toEqual(["Blue Monday"]);
		expect(second.playlists[0]?.songs.map((song) => song.title)).toEqual(["Midnight City"]);
		await findSimilar(server.apiBase, [...gym, ...run], {}, { configDir });
		expect(asked(server)).toHaveLength(2);
	});
});

// Runs the `modifiers` handler against the fake Last.fm API, for the test files that share it.
import { expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	createRunContext,
	type LogEntry,
	type Playlist,
	type PlaylistInput,
	type Plugin,
	RunPayload,
	SongDict,
	type SongInput,
} from "@ultrasonics/plugin-sdk";
import { createLastfmPlugin } from "../src/index.ts";
import { type FakeLastfm, fakeApiKey, type Route, startFakeLastfm } from "./fake-lastfm.ts";

let fake: FakeLastfm | undefined;
const configDirs: string[] = [];

/** Starts the fake for one test; `cleanUp` stops it. */
export function serve(...routes: Route[]): FakeLastfm {
	fake = startFakeLastfm({ routes });
	return fake;
}

/** A `configDir` of its own, as one account's plugin has; `cleanUp` removes it. */
export function tempConfigDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "ultrasonics-lastfm-"));
	configDirs.push(dir);
	return dir;
}

/** Stops the fake and removes every `configDir` a test made. Each test file runs it `afterEach`. */
export async function cleanUp(): Promise<void> {
	await fake?.stop();
	fake = undefined;
	for (const dir of configDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
}

/** A clock that only `sleep` and `advance` move, so pacing, waits and ages are measured, not slept. */
export function fakeClock() {
	let time = Date.UTC(2026, 11, 6, 12);
	const sleeps: number[] = [];
	return {
		sleeps,
		now: () => time,
		sleep: async (ms: number) => {
			sleeps.push(ms);
			time += ms;
		},
		advance: (ms: number) => {
			time += ms;
		},
	};
}

export interface RunOptions {
	apiKey?: string;
	clock?: ReturnType<typeof fakeClock>;
	/** The account's `configDir`. Left out, the run gets an empty one, so it starts with no cache. */
	configDir?: string;
}

/** Runs the `modifiers` handler on `playlists` through the SDK harness, as the runner would. */
export async function findSimilar(
	apiBase: string,
	playlists: PlaylistInput[],
	settings: Record<string, unknown> = {},
	options: RunOptions = {},
): Promise<{ playlists: Playlist[]; logs: LogEntry[] }> {
	const clock = options.clock ?? fakeClock();
	const plugin: Plugin = createLastfmPlugin({ apiBase, sleep: clock.sleep, now: clock.now });
	const logs: LogEntry[] = [];
	const payload = RunPayload.parse({
		component: "modifiers",
		appletId: "applet",
		runId: "run",
		deadlineMs: Date.now() + 60_000,
		configDir: options.configDir ?? tempConfigDir(),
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
export const asked = (server: FakeLastfm) =>
	server.requests.filter((request) => request.method === "track.getsimilar");

/** The title of each song the fake was asked about, in the order it was asked. */
export const tracksAsked = (server: FakeLastfm) =>
	asked(server).map((request) => request.query.get("track"));

/** `count` songs by Cher, titled `Song 0` onwards. */
export const numbered = (count: number): SongInput[] =>
	Array.from({ length: count }, (_, index) => ({ title: `Song ${index}`, artists: ["Cher"] }));

export const lines = (logs: LogEntry[], level: LogEntry["level"]) =>
	logs.filter((entry) => entry.level === level).map((entry) => entry.message);

/** A log line that names each of `values` in order, whatever the words between them. */
export const naming = (...values: (string | number)[]) =>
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

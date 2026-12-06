// The output tests' harness: runs the `outputs` handler through the SDK, as the runner would,
// against the in-process fake, with the clock and the config directory in the test's hands.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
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
import { createYouTubePlugin } from "../src/index.ts";
import {
	type FakeYouTube,
	fakeToken,
	type RecordedRequest,
	type Route,
	startFakeYouTube,
} from "./fake-youtube.ts";

/** Noon on 7 December 2026, Pacific time. */
export const noon = Date.UTC(2026, 11, 7, 20);
export const day = 24 * 3600 * 1000;
export const clock = { now: noon };

/** The plugin's config directory; every run in one test shares it, as one install's runs do. */
export const env: { configDir: string; fake?: FakeYouTube } = { configDir: "" };

/** For `beforeEach`. */
export function setUp(): void {
	env.configDir = mkdtempSync(join(tmpdir(), "ultrasonics-youtube-test-"));
	clock.now = noon;
}

/** For `afterEach`. */
export async function tearDown(): Promise<void> {
	await env.fake?.stop();
	env.fake = undefined;
	rmSync(env.configDir, { recursive: true, force: true });
}

export function serve(...routes: Route[]): FakeYouTube {
	env.fake = startFakeYouTube(routes);
	return env.fake;
}

export interface Run {
	result: OutputResult;
	logs: LogEntry[];
}

export interface RunOptions {
	appletId?: string;
	token?: string;
	sleep?: (ms: number) => Promise<void>;
	/** Collects the log lines here, so a run that throws still shows them. */
	logs?: LogEntry[];
}

/** Runs the `outputs` handler through the SDK harness, as the runner would. */
export async function runOutput(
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
		configDir: env.configDir,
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
export const own = (videoId: string): SongInput => ({
	title: `Song ${videoId}`,
	artists: ["Someone"],
	id: { youtube: videoId },
});
/** A well-formed video id the fake takes, though its catalogue lacks it. */
export const newId = (index: number, prefix = "N") => `${prefix}${String(index).padStart(10, "0")}`;
export const newIds = (count: number, prefix = "N") =>
	Array.from({ length: count }, (_, index) => newId(index, prefix));

export const playlist = (
	name: string,
	songs: SongInput[],
	id: Record<string, string> = {},
	extra: Partial<PlaylistInput> = {},
): PlaylistInput => ({ name, songs, id, ...extra });
export const dict = (...playlists: PlaylistInput[]): SongDictInput => ({ playlists });

export const lines = (logs: LogEntry[], level: LogEntry["level"]) =>
	logs.filter((entry) => entry.level === level).map((entry) => entry.message);

export const writes = (server: FakeYouTube): RecordedRequest[] =>
	server.requests.filter((request) => request.method !== "GET");
export const creates = (server: FakeYouTube) =>
	server.requests.filter((request) => request.method === "POST" && request.path === "/playlists");
export const adds = (server: FakeYouTube) =>
	server.requests.filter(
		(request) => request.method === "POST" && request.path === "/playlistItems",
	);
export const deletes = (server: FakeYouTube) =>
	server.requests.filter((request) => request.method === "DELETE");
/** The video each add asked for, in order. */
export const addedVideos = (server: FakeYouTube) =>
	adds(server).map(
		(request) =>
			(request.body as { snippet: { resourceId: { videoId: string } } }).snippet.resourceId.videoId,
	);
export const addedTo = (server: FakeYouTube) =>
	adds(server).map(
		(request) => (request.body as { snippet: { playlistId: string } }).snippet.playlistId,
	);
export const linksFile = (appletId = "applet") =>
	JSON.parse(
		readFileSync(join(env.configDir, "playlist-links", `applet-${appletId}.json`), "utf8"),
	) as Record<string, string>;

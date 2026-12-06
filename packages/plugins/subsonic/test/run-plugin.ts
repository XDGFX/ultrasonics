// Runs the plugin's handlers through the SDK harness, as the runner would.
import { afterEach, beforeEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	createRunContext,
	createTestContext,
	type LogEntry,
	type LogLevel,
	type OutputResult,
	type Plugin,
	RunPayload,
	type SongDictInput,
	type TestResult,
} from "@ultrasonics/plugin-sdk";
import subsonic from "../src/index.ts";
import {
	type FakeOptions,
	type FakeSubsonic,
	fakePassword,
	fakeUsername,
	startFakeSubsonic,
} from "./fake-subsonic.ts";

/** The plugin as the runner holds it, so its handlers take the contexts the harness builds. */
export const plugin: Plugin = subsonic;

/** Starts fakes for the calling test file, each stopped after the test that started it. */
export function fakeServers(): (options?: FakeOptions) => FakeSubsonic {
	const fakes: FakeSubsonic[] = [];
	afterEach(async () => {
		await Promise.all(fakes.splice(0).map((fake) => fake.stop()));
	});
	return (options) => {
		const fake = startFakeSubsonic(options);
		fakes.push(fake);
		return fake;
	};
}

export type Grant = Record<string, unknown>;

/** The fake user's username and password, for the server at `serverUrl`. */
export function passwordGrant(serverUrl: string): Grant {
	return { serverUrl, username: fakeUsername, secret: fakePassword };
}

function parsedGrant(grant: Grant): unknown {
	if (plugin.auth === undefined) throw new Error("subsonic declares no auth");
	return plugin.auth.fields.parse(grant);
}

export interface Read {
	songs: SongDictInput;
	logs: LogEntry[];
}

/** Runs the `inputs` handler. `logs` is filled as the handler logs, so a caller that passes it sees a failed run's lines too. */
export async function readInputs(
	instance: Record<string, unknown>,
	grant: Grant,
	logs: LogEntry[] = [],
): Promise<Read> {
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
		{ credentials: async () => parsedGrant(grant), log: (entry) => logs.push(entry) },
		{ declaresAuth: true },
	);
	const songs = await plugin.run.inputs?.(context);
	if (songs === undefined) throw new Error("subsonic has no inputs handler");
	return { songs, logs };
}

/** Runs `test()`, as "Test connection" does. */
export async function testConnection(grant: Grant, logs: LogEntry[] = []): Promise<TestResult> {
	const context = createTestContext(
		{ persistent: {}, configDir: "/nonexistent" },
		{ credentials: async () => parsedGrant(grant), log: (entry) => logs.push(entry) },
		{ declaresAuth: true },
	);
	const result = await plugin.test?.(context);
	if (result === undefined) throw new Error("subsonic has no test()");
	return result;
}

/** The messages logged at `level`, in order. */
export const logged = (logs: LogEntry[], level: LogLevel) =>
	logs.filter((entry) => entry.level === level).map((entry) => entry.message);

/** A fresh config directory for each test of the calling file, shared by every run in that test as one install's runs share theirs. */
export function configDirs(): () => string {
	let configDir = "";
	beforeEach(() => {
		configDir = mkdtempSync(join(tmpdir(), "ultrasonics-subsonic-test-"));
	});
	afterEach(() => rmSync(configDir, { recursive: true, force: true }));
	return () => configDir;
}

export interface Written {
	result: OutputResult;
	logs: LogEntry[];
}

export interface WriteOptions {
	configDir: string;
	appletId?: string;
	/** Collects the log lines here, so a run that throws still shows them. */
	logs?: LogEntry[];
}

/** Runs the `outputs` handler. */
export async function writeOutputs(
	songs: SongDictInput,
	instance: Record<string, unknown>,
	grant: Grant,
	options: WriteOptions,
): Promise<Written> {
	const logs = options.logs ?? [];
	const payload = RunPayload.parse({
		component: "outputs",
		appletId: options.appletId ?? "applet",
		runId: "run",
		deadlineMs: Date.now() + 60_000,
		configDir: options.configDir,
		persistent: {},
		instance: plugin.instanceSettings.outputs?.parse(instance),
		songs,
	});
	const context = createRunContext(
		payload,
		{ credentials: async () => parsedGrant(grant), log: (entry) => logs.push(entry) },
		{ declaresAuth: true },
	);
	const result = await plugin.run.outputs?.(context);
	if (result === undefined) throw new Error("subsonic has no outputs handler");
	return { result, logs };
}

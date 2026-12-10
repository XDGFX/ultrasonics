import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	cpSync,
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { InProcessExecutor } from "@ultrasonics/core";
import {
	type AccountStore,
	AUTO_KEY_FILE,
	openDatabase,
	resolveEncryptionKey,
} from "@ultrasonics/db";
import { defineAuth, definePlugin } from "@ultrasonics/plugin-sdk";
import { z } from "zod";
import { type FakeGitHub, release, startFakeGitHub } from "../test/fake-github-releases.ts";
import {
	exitsEntry,
	fixtureRegistry,
	holds,
	plex,
	registryOf,
	source,
} from "../test/fixture-plugins.ts";
import { EXIT_CODE } from "../test/worker-plugins/exits.ts";
import {
	type Applet,
	type AppletListing,
	InstanceInfo,
	type RunNowResult,
	RunSummary,
} from "./api.ts";
import { PROXY_NEEDS_TRUSTED_PROXIES, UNREADABLE_AUTH_SOURCE } from "./auth-source-setting.ts";
import { type BootResult, boot, LISTENING } from "./boot.ts";
import {
	DATABASE_FILE,
	HOST_REFUSAL,
	HOSTED_LOGIN_REFUSAL,
	parseConfiguration,
	V1_DATABASE_FILE,
} from "./configuration.ts";
import {
	eventually,
	installAccountOf,
	NO_GITHUB,
	recordingLogger,
	runStreamOf,
} from "./test-support.ts";
import {
	RELEASES_URL,
	UPDATE_CHECK_DELAYS,
	UPDATE_CHECK_LINES,
	type UpdateCheckOptions,
} from "./update-check.ts";
import { DEV_VERSION } from "./version.ts";

const KEY = "ab".repeat(32);
let dataDir: string;
let booted: BootResult | undefined;

afterEach(async () => {
	if (booted?.ok) await booted.stop();
	booted = undefined;
	if (dataDir) rmSync(dataDir, { recursive: true, force: true });
});

function env(overrides: Record<string, string | undefined>) {
	dataDir = mkdtempSync(join(tmpdir(), "ultrasonics-server-"));
	return { DATA_DIR: dataDir, PORT: "0", ...overrides };
}

async function bootWith(
	overrides: Record<string, string | undefined>,
	registry = fixtureRegistry,
	logger = recordingLogger(),
	updateCheck: UpdateCheckOptions = NO_GITHUB,
) {
	booted = await boot({ env: env(overrides), registry, logger, updateCheck });
	return booted;
}

/** A release image's settings: configured, stamped, and so checking for updates. */
const RELEASE = { ENCRYPTION_KEY: KEY, AUTH_SOURCE: "bootstrapped", ULTRASONICS_VERSION: "2.0.0" };

const instanceOf = async (result: BootResult) => {
	if (!result.ok) throw new Error(JSON.stringify(result.problems));
	const response = await fetch(new URL("/api/instance", result.server.url));
	return InstanceInfo.parse(await response.json());
};

async function post<T>(url: URL, path: string, body?: object): Promise<T> {
	const response = await fetch(new URL(path, url), {
		method: "POST",
		headers: { "content-type": "application/json" },
		...(body ? { body: JSON.stringify(body) } : {}),
	});
	return response.json() as Promise<T>;
}

/** Creates an applet whose input holds on {@link holds}, and runs it now. */
async function runHeld(url: URL): Promise<{ appletId: string; runId: string }> {
	const { id: appletId } = await post<Applet>(url, "/api/applets", {
		name: "held",
		enabled: true,
		definition: {
			inputs: [{ plugin: "held", settings: {} }],
			modifiers: [],
			outputs: [{ plugin: "sink", settings: {} }],
		},
	});
	const result = await post<RunNowResult>(url, `/api/applets/${appletId}/run`);
	if (result.kind !== "started") throw new Error(`run now answered ${result.kind}`);
	return { appletId, runId: result.runId };
}

/** Uses the database in `dataDir` while no server holds it open for writing. */
async function withStore<T>(read: (store: AccountStore) => Promise<T>): Promise<T> {
	const path = join(dataDir, DATABASE_FILE);
	const key = await resolveEncryptionKey(KEY, path);
	if (!key.ok) throw key.error;
	const db = await openDatabase({ path, encryptionKey: key.key });
	try {
		return await read(db.storeFor(installAccountOf(path)));
	} finally {
		db.close();
	}
}

const storedRun = (runId: string) => withStore((store) => store.runs.get(runId));

const settingsOf = (result: BootResult) => (result.ok ? [] : result.problems.map((p) => p.setting));

/** Boots again on the last test's data directory, as a restart with changed settings would. */
async function rebootWith(
	overrides: Record<string, string | undefined>,
	logger = recordingLogger(),
) {
	if (booted?.ok) await booted.stop();
	booted = await boot({
		env: { DATA_DIR: dataDir, PORT: "0", ...overrides },
		registry: fixtureRegistry,
		logger,
		updateCheck: NO_GITHUB,
	});
	return booted;
}

/**
 * The source a booted server runs on, read from how it treats a request from loopback with no
 * login header: `bootstrapped` lets it in, `proxy` answers `401`.
 */
async function sourceOf(result: BootResult) {
	if (!result.ok) throw new Error(JSON.stringify(result.problems));
	const { status } = await fetch(new URL("/api/instance", result.server.url));
	if (status === 200) return "bootstrapped";
	if (status === 401) return "proxy";
	throw new Error(`/api/instance answered ${status}`);
}

/** Writes a grant into a database made under `KEY` in a fresh data directory. */
async function encryptedUnderKey() {
	env({});
	await withStore((store) => store.credentials.put("spotify", { accessToken: "a" }, null));
}

const PROXIED = { AUTH_SOURCE: "proxy", TRUSTED_PROXIES: "172.30.0.2" };

test("a port in use fails boot, and nothing it started touches the closed database", async () => {
	const taken = Bun.serve({ port: 0, fetch: () => new Response() });
	const logger = recordingLogger();
	try {
		await expect(
			bootWith({ ENCRYPTION_KEY: KEY, PORT: String(taken.port) }, fixtureRegistry, logger),
		).rejects.toThrow();
		// The scheduler's first tick is immediate; give it time to reach the database.
		await Bun.sleep(100);
		expect(logger.lines.filter((line) => line.startsWith("error:"))).toEqual([]);
	} finally {
		await taken.stop(true);
	}
});

describe("configuration", () => {
	test("an empty environment boots on bootstrapped, with a key file it made", async () => {
		const result = await bootWith({});

		expect(await sourceOf(result)).toBe("bootstrapped");
		// Windows has no mode bits to set; there the folder's access list guards the key.
		if (process.platform !== "win32") {
			expect(statSync(join(dataDir, AUTO_KEY_FILE)).mode & 0o777).toBe(0o600);
		}
	});

	test("the listening line names the source, and says when AUTH_SOURCE sets it", async () => {
		const unset = recordingLogger();
		await bootWith({}, fixtureRegistry, unset);
		const set = recordingLogger();
		await rebootWith({ AUTH_SOURCE: "bootstrapped" }, set);

		const listening = (logger: typeof set) => logger.lines.find((line) => line.includes(LISTENING));
		expect(listening(unset)).toEndWith("(auth source bootstrapped)");
		expect(listening(set)).toEndWith("(auth source bootstrapped, set by AUTH_SOURCE)");
	});

	test.each([
		["5200 when PORT is unset", undefined, 5200],
		["PORT when it is set", "5000", 5000],
	])("the server listens on %s", async (_, port, expected) => {
		const result = await parseConfiguration(env({ ENCRYPTION_KEY: KEY, PORT: port }), {
			dataDir: "unused",
		});

		expect(result.ok && result.configuration.port).toBe(expected);
	});

	test("a lost key refuses boot, naming the key file and printing no key", async () => {
		await encryptedUnderKey();

		const result = await rebootWith({});

		expect(result.ok ? [] : result.problems).toEqual([
			{
				setting: "ENCRYPTION_KEY",
				message: `The database holds encrypted connections, but there's no key file at ${join(dataDir, AUTO_KEY_FILE)} and ENCRYPTION_KEY doesn't give a key. A new key couldn't read them, so ultrasonics won't make one. Put ultrasonics.key back from your backup of ${dataDir}, or set ENCRYPTION_KEY to the key you used before. If the key is lost for good, set ENCRYPTION_KEY to a new one from openssl rand -hex 32 and connect each service again.`,
			},
		]);
		expect(existsSync(join(dataDir, AUTO_KEY_FILE))).toBe(false);
	});

	test("a database encrypted under one given key boots under a different given key", async () => {
		await encryptedUnderKey();

		expect((await rebootWith({ ENCRYPTION_KEY: "cd".repeat(32) })).ok).toBe(true);
	});

	test.each([
		["a malformed key", { ENCRYPTION_KEY: "short" }, "ENCRYPTION_KEY"],
		["a source that isn't one", { AUTH_SOURCE: "nonsense" }, "AUTH_SOURCE"],
		[
			"a trusted proxy that isn't a CIDR",
			{ TRUSTED_PROXIES: "10.0.0.0/8, 300.1.1.1" },
			"TRUSTED_PROXIES",
		],
		["a header name with a space in it", { PROXY_USER_HEADER: "Remote User" }, "PROXY_USER_HEADER"],
	])("%s is refused", async (_, overrides, setting) => {
		expect(settingsOf(await bootWith(overrides))).toEqual([setting]);
	});

	test("oauth is a valid source that Phase 1 refuses to boot", async () => {
		const result = await bootWith({ AUTH_SOURCE: "oauth" });
		expect(result.ok ? [] : result.problems).toEqual([
			{ setting: "AUTH_SOURCE", message: HOSTED_LOGIN_REFUSAL },
		]);
	});

	test("proxy with no trusted proxies anywhere is refused", async () => {
		const result = await bootWith({ AUTH_SOURCE: "proxy" });
		expect(result.ok ? [] : result.problems).toEqual([
			{ setting: "TRUSTED_PROXIES", message: PROXY_NEEDS_TRUSTED_PROXIES },
		]);
	});

	test("proxy boots on trusted proxies stored by an earlier boot", async () => {
		await bootWith(PROXIED);

		expect(await sourceOf(await rebootWith({ AUTH_SOURCE: "proxy" }))).toBe("proxy");
	});

	test("a stored proxy boots on proxy with nothing configured", async () => {
		await bootWith(PROXIED);

		expect(await sourceOf(await rebootWith({}))).toBe("proxy");
	});

	test("AUTH_SOURCE=bootstrapped over a stored proxy is kept once the line is removed", async () => {
		await bootWith(PROXIED);
		await rebootWith({ AUTH_SOURCE: "bootstrapped" });

		expect(await sourceOf(await rebootWith({}))).toBe("bootstrapped");
	});

	test("a stored auth source that doesn't parse is refused, never read as bootstrapped", async () => {
		await bootWith({});
		if (booted?.ok) await booted.stop();
		booted = undefined;
		const db = new Database(join(dataDir, DATABASE_FILE));
		db.run(
			`INSERT INTO instance_settings (key, value) VALUES ('auth-source', '{"source":"open"}')`,
		);
		db.close();

		const result = await rebootWith({});

		expect(result.ok ? [] : result.problems).toEqual([
			{ setting: "AUTH_SOURCE", message: UNREADABLE_AUTH_SOURCE },
		]);
		expect(await sourceOf(await rebootWith({ AUTH_SOURCE: "bootstrapped" }))).toBe("bootstrapped");
	});
});

/** This computer's address on a network, which only a server on every interface answers on. */
const LAN_ADDRESS = Object.values(networkInterfaces())
	.flat()
	.find((entry) => entry && !entry.internal && entry.family === "IPv4")?.address;

/** The status `/api/instance` answers with on `address`, or `refused` when nothing listens there. */
async function statusOn(result: BootResult, address: string) {
	if (!result.ok) throw new Error(JSON.stringify(result.problems));
	try {
		return (await fetch(`http://${address}:${result.server.port}/api/instance`)).status;
	} catch {
		return "refused";
	}
}

/** Stores the network access choice in the last test's database, as the settings screen would. */
function storeNetworkAccess(open: boolean) {
	const db = new Database(join(dataDir, DATABASE_FILE));
	db.run("INSERT OR REPLACE INTO instance_settings (key, value) VALUES ('network-access', ?)", [
		JSON.stringify({ open }),
	]);
	db.close();
}

// Without a network there is no other address to try; every CI runner has one.
describe.skipIf(LAN_ADDRESS === undefined)("the listen address", () => {
	const lan = LAN_ADDRESS ?? "";
	const bootOffering = async (overrides: Record<string, string | undefined>) => {
		if (booted?.ok) await booted.stop();
		booted = await boot({
			env: { ...env({ ENCRYPTION_KEY: KEY }), ...overrides },
			registry: fixtureRegistry,
			logger: recordingLogger(),
			updateCheck: NO_GITHUB,
			offersNetworkAccess: true,
		});
		return booted;
	};
	/** Boots once to make the database, stores the choice, and boots again as `boot` says. */
	const bootStored = async (open: boolean, again: () => Promise<BootResult>) => {
		await bootOffering({});
		if (booted?.ok) await booted.stop();
		booted = undefined;
		storeNetworkAccess(open);
		return again();
	};
	const rebootOffering = (overrides: Record<string, string | undefined>) =>
		boot({
			env: { DATA_DIR: dataDir, PORT: "0", ENCRYPTION_KEY: KEY, ...overrides },
			registry: fixtureRegistry,
			logger: recordingLogger(),
			updateCheck: NO_GITHUB,
			offersNetworkAccess: true,
		}).then((result) => {
			booted = result;
			return result;
		});

	test("offering network access with nothing stored, listens on this computer only", async () => {
		const result = await bootOffering({});
		expect(await statusOn(result, "127.0.0.1")).toBe(200);
		expect(await statusOn(result, lan)).toBe("refused");
	});

	test("offering network access stored open, listens on every interface", async () => {
		const result = await bootStored(true, () => rebootOffering({}));
		expect(await statusOn(result, "127.0.0.1")).toBe(200);
		expect(await statusOn(result, lan)).toBe(200);
	});

	test("without the offer, listens on every interface whatever is stored", async () => {
		const result = await bootStored(false, () => rebootWith({ ENCRYPTION_KEY: KEY }));
		expect(await statusOn(result, lan)).toBe(200);
	});

	test.each([
		["127.0.0.1 over a stored open choice closes it", "127.0.0.1", true, "refused"],
		["0.0.0.0 over a stored closed choice opens it", "0.0.0.0", false, 200],
	] as const)("HOST=%s", async (_, host, stored, onLan) => {
		const result = await bootStored(stored, () => rebootOffering({ HOST: host }));
		expect(await statusOn(result, "127.0.0.1")).toBe(200);
		expect(await statusOn(result, lan)).toBe(onLan);
	});

	test("HOST=127.0.0.1 keeps a build without the offer to this computer", async () => {
		const result = await bootWith({ ENCRYPTION_KEY: KEY, HOST: "127.0.0.1" });
		expect(await statusOn(result, lan)).toBe("refused");
	});
});

test.each(["localhost", "every", "0.0.0.0:5200"])("HOST=%s refuses boot", async (host) => {
	const result = await bootWith({ HOST: host });
	expect(result.ok ? [] : result.problems).toEqual([{ setting: "HOST", message: HOST_REFUSAL }]);
});

describe("boot", () => {
	test("migrates from the migrations folder it is given", async () => {
		const settings = env({ ENCRYPTION_KEY: KEY, AUTH_SOURCE: "bootstrapped" });
		const migrationsFolder = join(dataDir, "migrations");
		cpSync(fileURLToPath(new URL("../../db/migrations", import.meta.url)), migrationsFolder, {
			recursive: true,
		});
		const journalPath = join(migrationsFolder, "meta", "_journal.json");
		const journal = JSON.parse(readFileSync(journalPath, "utf8"));
		const last = journal.entries.at(-1);
		journal.entries.push({ ...last, idx: last.idx + 1, when: last.when + 1, tag: "9999_given" });
		writeFileSync(journalPath, JSON.stringify(journal));
		writeFileSync(join(migrationsFolder, "9999_given.sql"), "CREATE TABLE `given` (`id` text);");

		booted = await boot({
			env: settings,
			registry: fixtureRegistry,
			logger: recordingLogger(),
			migrationsFolder,
		});

		if (!booted.ok) throw new Error(JSON.stringify(booted.problems));
		const sqlite = new Database(join(dataDir, DATABASE_FILE), { readonly: true });
		try {
			expect(
				sqlite
					.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'given'")
					.all(),
			).toEqual([{ name: "given" }]);
		} finally {
			sqlite.close();
		}
	});

	test("a run left running by the last process is interrupted, and the count logged", async () => {
		env({});
		const runId = await withStore(async (store) => {
			const applet = await store.applets.create({
				name: "left running",
				definition: {
					inputs: [{ plugin: "source", settings: { playlist: "a" } }],
					modifiers: [],
					outputs: [{ plugin: "plex", settings: {} }],
				},
			});
			return store.runs.start(applet.id, "manual");
		});

		const logger = recordingLogger();
		booted = await boot({
			env: { DATA_DIR: dataDir, PORT: "0", ENCRYPTION_KEY: KEY, AUTH_SOURCE: "bootstrapped" },
			registry: fixtureRegistry,
			logger,
		});
		if (!booted.ok) throw new Error(JSON.stringify(booted.problems));
		const response = await fetch(new URL(`/api/runs/${runId}`, booted.server.url));
		expect(((await response.json()) as { status: string }).status).toBe("interrupted");
		expect(logger.lines.some((line) => line.includes("1 run"))).toBe(true);
	});

	test("a run interrupted at boot keeps one end time, however often it is read", async () => {
		env({});
		const runId = await withStore(async (store) => {
			const applet = await store.applets.create({
				name: "left running",
				definition: {
					inputs: [{ plugin: "source", settings: { playlist: "a" } }],
					modifiers: [],
					outputs: [{ plugin: "plex", settings: {} }],
				},
			});
			return store.runs.start(applet.id, "manual");
		});
		const beforeBoot = Date.now();
		booted = await boot({
			env: { DATA_DIR: dataDir, PORT: "0", ENCRYPTION_KEY: KEY, AUTH_SOURCE: "bootstrapped" },
			registry: fixtureRegistry,
			logger: recordingLogger(),
		});
		if (!booted.ok) throw new Error(JSON.stringify(booted.problems));
		const { url } = booted.server;

		const reads: { finishedAt: number | null; endAt: number | undefined }[] = [];
		for (let read = 0; read < 2; read++) {
			const summary = RunSummary.parse(
				await (await fetch(new URL(`/api/runs/${runId}`, url))).json(),
			);
			const events = await runStreamOf(
				await fetch(new URL(`/api/runs/${runId}/events`, url)),
			).rest();
			reads.push({ finishedAt: summary.finishedAt, endAt: events.at(-1)?.at });
			await Bun.sleep(5);
		}
		const finishedAt = reads[0]?.finishedAt ?? null;
		expect(finishedAt).toBeGreaterThanOrEqual(beforeBoot);
		expect(reads).toEqual([
			{ finishedAt, endAt: finishedAt ?? undefined },
			{ finishedAt, endAt: finishedAt ?? undefined },
		]);
	});

	test("a slot missed while the server was down runs once, on the first tick at boot", async () => {
		env({});
		const hourly = {
			kind: "interval",
			unit: "hour",
			count: 1,
			anchor: "2026-01-01T00:00",
			timeZone: "UTC",
		} as const;
		const appletId = await withStore(async (store) => {
			await store.pluginSettings.put("source", { region: "au" });
			const applet = await store.applets.create({
				name: "missed while down",
				definition: {
					inputs: [{ plugin: "source", settings: { playlist: "a" } }],
					modifiers: [],
					outputs: [{ plugin: "plex", settings: {} }],
				},
			});
			// Three hourly slots ago, so three were missed.
			await store.applets.setSchedule(applet.id, {
				schedule: hourly,
				nextRunAt: Date.now() - 3 * 3_600_000,
			});
			return applet.id;
		});

		booted = await boot({
			env: { DATA_DIR: dataDir, PORT: "0", ENCRYPTION_KEY: KEY, AUTH_SOURCE: "bootstrapped" },
			registry: fixtureRegistry,
			logger: recordingLogger(),
			executor: new InProcessExecutor(),
		});
		if (!booted.ok) throw new Error(JSON.stringify(booted.problems));
		const { url } = booted.server;
		await eventually(async () => {
			const response = await fetch(new URL("/api/applets", url));
			const [listing] = (await response.json()) as AppletListing[];
			expect(listing?.state).toBe("idle");
			expect(listing?.lastRun).not.toBeNull();
		});
		const runs = await withStore((store) => store.runs.listForApplet(appletId));
		expect(runs.map((run) => run.trigger)).toEqual(["schedule"]);
	});

	test("a plugin that exits its process fails its own run, and the server carries on", async () => {
		const result = await bootWith(
			{ ENCRYPTION_KEY: KEY, AUTH_SOURCE: "bootstrapped" },
			{ ...fixtureRegistry, exits: exitsEntry },
		);
		if (!result.ok) throw new Error(JSON.stringify(result.problems));
		const { url } = result.server;
		const { id: appletId } = await post<Applet>(url, "/api/applets", {
			name: "exits",
			enabled: true,
			definition: {
				inputs: [{ plugin: "exits", settings: {} }],
				modifiers: [],
				outputs: [{ plugin: "sink", settings: {} }],
			},
		});
		const started = await post<RunNowResult>(url, `/api/applets/${appletId}/run`);
		if (started.kind !== "started") throw new Error(`run now answered ${started.kind}`);

		await eventually(async () => {
			const response = await fetch(new URL(`/api/runs/${started.runId}`, url));
			expect(RunSummary.parse(await response.json()).status).toBe("failed");
		});
		expect((await fetch(new URL("/api/applets", url))).status).toBe(200);

		await result.stop();
		booted = undefined;
		const run = await storedRun(started.runId);
		expect(run?.stages).toContainEqual(
			expect.objectContaining({
				type: "stage",
				plugin: "exits",
				state: "finished",
				error: {
					code: "threw",
					message: expect.stringContaining(String(EXIT_CODE)),
				},
			}),
		);
	});

	test("a settings schema outside the renderable subset aborts boot with its path", async () => {
		const nested = definePlugin({
			name: "nested",
			description: "A test fixture",
			version: "1.0.0",
			mode: ["playlists"],
			instanceSettings: { inputs: z.object({ deep: z.object({ x: z.string() }) }) },
			run: { inputs: async () => ({ playlists: [] }) },
		});
		const result = await bootWith(
			{ ENCRYPTION_KEY: KEY, AUTH_SOURCE: "bootstrapped" },
			registryOf(source, nested),
		);
		expect(result.ok ? [] : result.problems).toEqual([
			{ setting: "plugins", message: expect.stringMatching(/"nested".*\["deep"\]/) },
		]);
	});

	test("two plugins declaring one service with different specs abort boot", async () => {
		const otherPlex = definePlugin({
			name: "other-plex",
			description: "A test fixture",
			version: "1.0.0",
			mode: ["playlists"],
			auth: defineAuth({
				service: "plex",
				flow: "token",
				fields: z.object({ apiKey: z.string() }),
			}),
			instanceSettings: { outputs: z.object({}) },
			run: { outputs: async () => ({ playlists: [] }) },
		});
		const result = await bootWith(
			{ ENCRYPTION_KEY: KEY, AUTH_SOURCE: "bootstrapped" },
			registryOf(plex, otherPlex),
		);
		expect(result.ok ? [] : result.problems).toEqual([
			{ setting: "plugins", message: expect.stringMatching(/"other-plex".*"plex"/) },
		]);
	});

	test("a stop interrupts a run still going after the grace period, keeping its journal", async () => {
		booted = await boot({
			env: env({ ENCRYPTION_KEY: KEY, AUTH_SOURCE: "bootstrapped" }),
			registry: fixtureRegistry,
			logger: recordingLogger(),
			// The held input waits on this thread's `holds`, which a worker cannot reach.
			executor: new InProcessExecutor(),
			shutdownGraceMs: 0,
		});
		if (!booted.ok) throw new Error(JSON.stringify(booted.problems));
		const { runId } = await runHeld(booted.server.url);
		const hold = await holds.next();

		await booted.stop();
		booted = undefined;
		hold.release();

		const run = await storedRun(runId);
		expect(run?.status).toBe("interrupted");
		expect(run?.stages).toEqual([
			expect.objectContaining({ type: "stage", plugin: "held", state: "started" }),
			expect.objectContaining({ type: "end", status: "interrupted" }),
		]);
	});

	describe("beside a v1 install", () => {
		/**
		 * Writes a database with v1's three tables at `name` in a fresh data directory, to boot with no
		 * settings, as v1's compose file starts it.
		 */
		function withV1Database(name: string) {
			const overrides = env({});
			const path = join(dataDir, name);
			const v1 = new Database(path);
			v1.run(`CREATE TABLE ultrasonics (key TEXT, value TEXT);
				CREATE TABLE plugins (id INTEGER PRIMARY KEY, plugin TEXT, version FLOAT, settings TEXT);
				CREATE TABLE applets (id TEXT PRIMARY KEY, lastrun TEXT, data TEXT);
				INSERT INTO applets VALUES ('a1', 'False', '{}');`);
			v1.close();
			return { overrides, path, before: readFileSync(path) };
		}

		test("v1's volume boots with no settings, leaving v1's database as it was", async () => {
			const { overrides, path, before } = withV1Database(V1_DATABASE_FILE);
			booted = await boot({ env: overrides, registry: fixtureRegistry, logger: recordingLogger() });

			expect(await sourceOf(booted)).toBe("bootstrapped");
			expect(readFileSync(path)).toEqual(before);
			expect(existsSync(join(dataDir, DATABASE_FILE))).toBe(true);
			expect(existsSync(join(dataDir, AUTO_KEY_FILE))).toBe(true);
		});

		test("boot imports v1's database before it listens, and reports where", async () => {
			const { overrides } = withV1Database(V1_DATABASE_FILE);
			const logger = recordingLogger();
			booted = await boot({ env: overrides, registry: fixtureRegistry, logger });

			expect(booted.ok).toBe(true);
			const report = join(dataDir, "v1-import-report.md");
			expect(existsSync(report)).toBe(true);
			const imported = logger.lines.findIndex((line) => line.includes(report));
			const listening = logger.lines.findIndex((line) => line.includes(LISTENING));
			expect(imported).toBeGreaterThan(-1);
			expect(imported).toBeLessThan(listening);
		});

		test("a v1 database where v2's belongs refuses boot, naming the file", async () => {
			const { overrides, path } = withV1Database(DATABASE_FILE);
			booted = await boot({ env: overrides, registry: fixtureRegistry, logger: recordingLogger() });

			if (booted.ok) throw new Error("booted on a v1 database");
			expect(booted.problems).toEqual([
				{ setting: "DATA_DIR", message: expect.stringContaining(path) },
			]);
		});
	});

	test("the image's ULTRASONICS_INSTALL=docker makes its update notice show the pull line", async () => {
		const result = await bootWith(
			{
				ENCRYPTION_KEY: KEY,
				AUTH_SOURCE: "bootstrapped",
				ULTRASONICS_VERSION: "2.0.0-beta.1",
				ULTRASONICS_INSTALL: "docker",
			},
			fixtureRegistry,
			recordingLogger(),
		);
		if (!result.ok) throw new Error(JSON.stringify(result.problems));
		const response = await fetch(new URL("/api/instance", result.server.url));
		expect(InstanceInfo.parse(await response.json()).updates).toBe("docker");
	});

	test("a configured boot listens and serves the API, saying which version it is", async () => {
		const logger = recordingLogger();
		const result = await bootWith(
			{ ENCRYPTION_KEY: KEY, AUTH_SOURCE: "bootstrapped", ULTRASONICS_VERSION: "2.0.0-beta.1" },
			fixtureRegistry,
			logger,
		);
		if (!result.ok) throw new Error(JSON.stringify(result.problems));
		const response = await fetch(new URL("/api/instance", result.server.url));
		expect(await response.json()).toEqual({
			exposure: null,
			version: "2.0.0-beta.1",
			updateCheck: true,
			update: null,
			updates: null,
		});
		expect(logger.lines[0]).toBe("info: ultrasonics 2.0.0-beta.1");
	});

	test("a boot that refuses still says which version it is", async () => {
		const logger = recordingLogger();
		await bootWith({ ENCRYPTION_KEY: "short" }, fixtureRegistry, logger);
		expect(logger.lines).toEqual([`info: ultrasonics ${DEV_VERSION}`]);
	});
});

describe("the update check at boot", () => {
	let fake: FakeGitHub;
	beforeEach(() => {
		fake = startFakeGitHub(RELEASES_URL);
	});
	afterEach(() => fake.stop());

	/** Asks the fake as soon as boot has finished, where a real install waits minutes. */
	const atOnce = (): UpdateCheckOptions => ({
		releasesUrl: fake.releasesUrl,
		delays: { ...UPDATE_CHECK_DELAYS, firstMinMs: 0, firstMaxMs: 0 },
	});

	test("boot listens, serves and stops while GitHub never answers", async () => {
		fake.hold();
		const logger = recordingLogger();

		const result = await bootWith(RELEASE, fixtureRegistry, logger, atOnce());

		await eventually(() => expect(fake.requests).toHaveLength(1));
		expect(await instanceOf(result)).toMatchObject({ updateCheck: true, update: null });
		if (result.ok) await result.stop();
		booted = undefined;
		// The request was aborted, not waited for, and that is not worth an operator's attention.
		const afterListening = logger.lines.slice(
			logger.lines.findIndex((line) => line.includes(LISTENING)) + 1,
		);
		expect(afterListening.filter((line) => !line.startsWith("info: "))).toEqual([
			expect.stringMatching(/^debug: /),
		]);
	});

	test("a newer release found after boot is reported", async () => {
		fake.releases = [release("v2.0.1")];
		const result = await bootWith(RELEASE, fixtureRegistry, recordingLogger(), atOnce());
		await eventually(async () =>
			expect((await instanceOf(result)).update).toMatchObject({ version: "2.0.1" }),
		);
	});

	test("a restart within a day of the last attempt makes no request", async () => {
		const logger = recordingLogger();
		const first = await bootWith(RELEASE, fixtureRegistry, logger, atOnce());
		await eventually(() => expect(fake.requests).toHaveLength(1));
		if (first.ok) await first.stop();

		// The same data directory, so the same record.
		booted = await boot({
			env: { ...RELEASE, DATA_DIR: dataDir, PORT: "0" },
			registry: fixtureRegistry,
			logger,
			updateCheck: atOnce(),
		});
		await instanceOf(booted);
		await Bun.sleep(50);

		expect(fake.requests).toHaveLength(1);
	});

	test.each([
		["on", RELEASE, true],
		["off-by-configuration", { ...RELEASE, UPDATE_CHECK: "off" }, false],
		["no-version", { ...RELEASE, ULTRASONICS_VERSION: undefined }, false],
		["no-version", { ...RELEASE, ULTRASONICS_VERSION: "edge" }, false],
	] as const)("boot says the check is %s, after it is listening", async (state, settings, on) => {
		const logger = recordingLogger();
		const result = await bootWith(settings, fixtureRegistry, logger, atOnce());

		const listening = logger.lines.findIndex((line) => line.includes(LISTENING));
		expect(logger.lines.indexOf(`info: ${UPDATE_CHECK_LINES[state]}`)).toBeGreaterThan(listening);
		expect((await instanceOf(result)).updateCheck).toBe(on);
		if (!on) {
			await Bun.sleep(50);
			expect(fake.requests).toHaveLength(0);
		}
	});

	test.each(["", "on"])("UPDATE_CHECK=%p leaves the check on, as unset does", async (value) => {
		const result = await bootWith({ ...RELEASE, UPDATE_CHECK: value });
		expect((await instanceOf(result)).updateCheck).toBe(true);
	});

	test.each(["false", "OFF", "0"])(
		"UPDATE_CHECK=%p refuses boot, with the other problems",
		async (value) => {
			const result = await bootWith({ ENCRYPTION_KEY: "short", UPDATE_CHECK: value });
			if (result.ok) throw new Error(`booted with UPDATE_CHECK=${value}`);
			expect(result.problems.map((problem) => problem.setting)).toEqual([
				"ENCRYPTION_KEY",
				"UPDATE_CHECK",
			]);
			expect(result.problems[1]?.message).toBe(`UPDATE_CHECK must be on or off, not "${value}"`);
		},
	);
});

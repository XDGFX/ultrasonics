import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConfigurationProblem } from "@ultrasonics/server";
import { refusalMessage } from "@ultrasonics/server";
import { dataFolder } from "./data-folder.ts";
import { FATAL_TITLE, fatalMessage } from "./fatal-message.ts";
import { openerFor } from "./open-browser.ts";
import { CHECKSUMS_FILE, RELEASE_DOWNLOADS } from "./self-update.ts";
import { writeLock } from "./single-instance.ts";
import {
	alreadyRunningLine,
	type DesktopBuild,
	type DesktopSystem,
	LOCK_FILE,
	LOG_FILE,
	PORT_RECHECK_MS,
	portInUseMessage,
	RESTARTED_FROM,
	runDesktop,
} from "./start-desktop.ts";

/** Retries `check` until it passes, for what follows a timer. */
async function eventually(check: () => void, ms = 2_000) {
	const until = Date.now() + ms;
	for (;;) {
		try {
			return check();
		} catch (error) {
			if (Date.now() > until) throw error;
			await Bun.sleep(20);
		}
	}
}

import type { TrayHandlers } from "./tray.ts";

let folders: string[] = [];
afterEach(() => {
	for (const folder of folders) rmSync(folder, { recursive: true, force: true });
	folders = [];
});

function tempFolder(): string {
	const folder = mkdtempSync(join(tmpdir(), "ultrasonics-start-desktop-"));
	folders.push(folder);
	return folder;
}

function build(): DesktopBuild {
	const embedded = join(tempFolder(), "index.html");
	writeFileSync(embedded, "<html></html>");
	return {
		registry: {},
		workerEntry: "file:///plugin-worker.js",
		trayWorkerEntry: TRAY_WORKER,
		app: { hash: "abc", files: [["web/index.html", embedded]] },
		version: "1.2.3",
	};
}

const TRAY_WORKER = "file:///tray-worker.js";
const PORT = 5200;
const OUR_URL = `http://127.0.0.1:${PORT}/`;
const OUR_PID = 1000;
const OTHER_PID = 2000;

type BootOutcome = { listens: true } | { refuses: ConfigurationProblem[] } | { throws: unknown };

const portInUse = Object.assign(new Error(`Failed to start server. Is port ${PORT} in use?`), {
	code: "EADDRINUSE",
});

/**
 * A system on `platform` whose home is a temporary folder, `alive` pids running, the server at
 * a lock's URL answering when `answering()`, and boot ending as `outcome` once `listen()` is called.
 */
function fakeSystem(
	options: {
		platform?: NodeJS.Platform;
		env?: Record<string, string | undefined>;
		outcome?: BootOutcome;
		alive?: number[];
		answering?: () => boolean;
		/** Runs while the port-in-use path waits. */
		whileWaiting?: () => void;
		/** Gives the system a tray, whose stop finishes when `removeTray()` is called. */
		tray?: boolean;
		/** What `fetch` answers for these URLs, as a GitHub release's downloads would. */
		serve?: Record<string, string>;
		execPath?: string;
	} = {},
) {
	const outcome = options.outcome ?? { listens: true };
	const events: string[] = [];
	const exits: number[] = [];
	const fatals: [string, string][] = [];
	const printed: string[] = [];
	const booted: Parameters<DesktopSystem["boot"]>[0][] = [];
	let stopSignal: ((reason: string) => Promise<void>) | undefined;
	let crash: ((error: unknown) => void) | undefined;
	let listen: () => void = () => {};
	let trayHandlers: TrayHandlers | undefined;
	let removeTray: () => void = () => {};
	const trayRemoved = new Promise<void>((done) => {
		removeTray = done;
	});
	const listening = new Promise<void>((done) => {
		listen = done;
	});
	let called: () => void = () => {};
	const bootCalled = new Promise<void>((done) => {
		called = done;
	});
	const line = (message: string) => void printed.push(message);
	const system: DesktopSystem = {
		platform: options.platform ?? "darwin",
		env: options.env ?? {},
		home: tempFolder(),
		pid: OUR_PID,
		isAlive: (pid) => (options.alive ?? [OUR_PID]).includes(pid),
		fetch: async (url) => {
			events.push(`fetch ${url}`);
			const served = options.serve?.[url];
			if (served !== undefined) return new Response(served);
			if (options.answering?.()) return new Response("{}", { status: 200 });
			throw new TypeError("connection refused");
		},
		spawn: (command) => {
			events.push(`spawn ${command.join(" ")}`);
			return { exited: Promise.resolve(0) };
		},
		sleep: async (ms) => {
			events.push(`sleep ${ms}`);
			options.whileWaiting?.();
		},
		now: () => new Date("2026-12-10T09:30:00.000Z"),
		terminal: { debug: line, info: line, warn: line, error: line },
		showFatal: (title, message) => void fatals.push([title, message]),
		tray: ({ trayWorkerEntry }) =>
			options.tray
				? {
						start: (handlers) => {
							events.push(`tray start ${trayWorkerEntry}`);
							trayHandlers = handlers;
						},
						stop: () => {
							events.push("tray stop");
							return trayRemoved;
						},
					}
				: undefined,
		onStopSignal: (stop) => {
			stopSignal = stop;
		},
		onCrash: (handler) => {
			crash = handler;
		},
		exit: (code) => void exits.push(code),
		arch: "arm64",
		execPath: options.execPath ?? "/Applications/ultrasonics.app/Contents/MacOS/ultrasonics",
		unzip: async () => {},
		relaunch: (executable, env) =>
			void events.push(`relaunch ${executable} ${JSON.stringify(env)}`),
		boot: async (bootOptions) => {
			booted.push(bootOptions);
			bootOptions.logger.info("booting");
			events.push("boot");
			called();
			await listening;
			if ("refuses" in outcome) return { ok: false, problems: outcome.refuses };
			if ("throws" in outcome) throw outcome.throws;
			events.push("listening");
			return {
				ok: true,
				server: { port: PORT } as Bun.Server<undefined>,
				stop: async () => void events.push("stopped"),
			};
		},
	};
	const folder = dataFolder(system);
	return {
		system,
		folder,
		lockPath: join(folder, LOCK_FILE),
		logPath: join(folder, LOG_FILE),
		events,
		exits,
		fatals,
		printed,
		booted,
		listen,
		bootCalled,
		stop: (reason: string) => stopSignal?.(reason),
		crash: (error: unknown) => crash?.(error),
		trayHandlers: () => trayHandlers,
		removeTray,
	};
}

/** Runs the app, letting boot finish as soon as it is called. */
async function run(fake: ReturnType<typeof fakeSystem>) {
	fake.listen();
	await runDesktop(build(), fake.system);
}

const log = (fake: ReturnType<typeof fakeSystem>) => readFileSync(fake.logPath, "utf8");

test("boot gets the data folder as its default and never sees DATA_DIR", async () => {
	const dataDir = tempFolder();
	const fake = fakeSystem({ env: { DATA_DIR: dataDir, PORT: "6100" } });
	await run(fake);
	expect(fake.folder).toBe(dataDir);
	expect(fake.booted[0]?.defaultDataDir).toBe(dataDir);
	expect(fake.booted[0]?.env).toEqual({ PORT: "6100", ULTRASONICS_VERSION: "1.2.3" });
	expect(fake.booted[0]?.webRoot).toBe(join(dataDir, "app", "abc", "web"));
	expect(fake.booted[0]?.migrationsFolder).toBe(join(dataDir, "app", "abc", "migrations"));
});

test("with no lock file, the browser opens on 127.0.0.1 only once the server listens", async () => {
	const fake = fakeSystem();
	const running = runDesktop(build(), fake.system);
	await fake.bootCalled;
	await Bun.sleep(0);
	expect(fake.events).toEqual(["boot"]);
	fake.listen();
	await running;
	expect(fake.events).toEqual([
		"boot",
		"listening",
		`spawn ${openerFor("darwin", OUR_URL).join(" ")}`,
	]);
	expect(fake.exits).toEqual([]);
});

test("once listening, the lock file holds this process's pid and URL", async () => {
	const fake = fakeSystem();
	await run(fake);
	expect(JSON.parse(readFileSync(fake.lockPath, "utf8"))).toEqual({ pid: OUR_PID, url: OUR_URL });
});

test("a lock file naming a running instance that answers opens the browser on it and exits 0 without booting", async () => {
	const fake = fakeSystem({ alive: [OUR_PID, OTHER_PID], answering: () => true });
	const theirs = "http://127.0.0.1:5300/";
	writeLock(join(tempFolderFor(fake), LOCK_FILE), { pid: OTHER_PID, url: theirs });
	await run(fake);
	expect(fake.booted).toEqual([]);
	expect(fake.events).toEqual([
		`fetch ${theirs}api/instance`,
		`spawn ${openerFor("darwin", theirs).join(" ")}`,
	]);
	expect(fake.exits).toEqual([0]);
	expect(log(fake)).toContain(alreadyRunningLine(theirs));
});

test.each([
	["its process is gone", { alive: [OUR_PID], answering: () => true }],
	["its server doesn't answer", { alive: [OUR_PID, OTHER_PID], answering: () => false }],
])("a stale lock file, where %s, is replaced once listening", async (_, options) => {
	const fake = fakeSystem(options);
	writeLock(join(tempFolderFor(fake), LOCK_FILE), {
		pid: OTHER_PID,
		url: "http://127.0.0.1:5300/",
	});
	await run(fake);
	expect(fake.booted).toHaveLength(1);
	expect(JSON.parse(readFileSync(fake.lockPath, "utf8"))).toEqual({ pid: OUR_PID, url: OUR_URL });
	expect(fake.exits).toEqual([]);
});

test("a port in use whose lock answers after the wait opens the browser on it and exits 0", async () => {
	const theirs = "http://127.0.0.1:5200/";
	let raced = false;
	const fake = fakeSystem({
		outcome: { throws: portInUse },
		alive: [OUR_PID, OTHER_PID],
		answering: () => raced,
		// The first launch writes its lock while this one waits.
		whileWaiting: () => {
			writeLock(fake.lockPath, { pid: OTHER_PID, url: theirs });
			raced = true;
		},
	});
	await run(fake);
	expect(fake.events).toEqual([
		"boot",
		`sleep ${PORT_RECHECK_MS}`,
		`fetch ${theirs}api/instance`,
		`spawn ${openerFor("darwin", theirs).join(" ")}`,
	]);
	expect(fake.exits).toEqual([0]);
	expect(fake.fatals).toEqual([]);
});

test.each([
	[{}, 5200],
	[{ PORT: "6100" }, 6100],
])(
	"a port in use with no answering lock is fatal, with env %p naming port %p",
	async (env, port) => {
		const fake = fakeSystem({ env, outcome: { throws: portInUse } });
		await run(fake);
		expect(fake.events).toEqual(["boot", `sleep ${PORT_RECHECK_MS}`]);
		expect(fake.fatals).toEqual([
			[FATAL_TITLE, fatalMessage(portInUseMessage(port), fake.logPath)],
		]);
		expect(fake.exits).toEqual([1]);
		expect(log(fake)).toContain(portInUseMessage(port));
		expect(existsSync(fake.lockPath)).toBe(false);
	},
);

test("a boot refusal shows the problems list and the log's path, logs it, and exits 1", async () => {
	const problems = [{ setting: "PORT", message: 'PORT must be a port number, not "x"' }];
	const fake = fakeSystem({ outcome: { refuses: problems } });
	await run(fake);
	expect(fake.fatals).toEqual([
		[FATAL_TITLE, fatalMessage(refusalMessage(problems), fake.logPath)],
	]);
	expect(fake.fatals[0]?.[1]).toEndWith(`\n\nThe log is at ${fake.logPath}.`);
	expect(fake.exits).toEqual([1]);
	expect(log(fake)).toContain(problems[0]?.message ?? "");
	expect(fake.events).not.toContain(expect.stringMatching(/^spawn/));
});

test("a boot that throws shows its message, logs its stack, and exits 1", async () => {
	const error = new Error("database is locked");
	const fake = fakeSystem({ outcome: { throws: error } });
	await run(fake);
	expect(fake.fatals[0]?.[1]).toContain(error.message);
	expect(fake.exits).toEqual([1]);
	expect(log(fake)).toContain(error.stack ?? "");
});

test("an unpack that fails is fatal, before boot", async () => {
	const fake = fakeSystem();
	const broken = build();
	broken.app = { hash: "abc", files: [["web/index.html", join(tempFolder(), "missing")]] };
	await runDesktop(broken, fake.system);
	expect(fake.booted).toEqual([]);
	expect(fake.fatals[0]?.[0]).toBe(FATAL_TITLE);
	expect(fake.exits).toEqual([1]);
});

test("a stop drains the server, removes the lock file and exits 0", async () => {
	const fake = fakeSystem();
	await run(fake);
	await fake.stop("SIGTERM");
	expect(fake.events.at(-1)).toBe("stopped");
	expect(existsSync(fake.lockPath)).toBe(false);
	expect(fake.exits).toEqual([0]);
});

describe("updating in the app (ADR-0047)", () => {
	const tag = "v2.0.0-beta.6";
	const base = `${RELEASE_DOWNLOADS}/${tag}`;
	const newRelease = "new release";
	const sha = createHash("sha256").update(newRelease).digest("hex");

	test("an update swaps the file in, stops as quit does, then starts the new one", async () => {
		const executable = join(tempFolder(), "ultrasonics-linux-arm64");
		writeFileSync(executable, "old release");
		const fake = fakeSystem({
			platform: "linux",
			execPath: executable,
			serve: {
				[`${base}/${CHECKSUMS_FILE}`]: `${sha}  ultrasonics-linux-arm64\n`,
				[`${base}/ultrasonics-linux-arm64`]: newRelease,
			},
		});
		await run(fake);
		const updater = fake.booted[0]?.selfUpdater;
		expect(updater?.progress()).toBeNull();
		expect(await updater?.install({ version: "2.0.0-beta.6", tag })).toEqual({ ok: true });
		expect(readFileSync(executable, "utf8")).toBe(newRelease);
		// Full while it restarts: the release file's bytes, not the checksums'.
		expect(updater?.progress()?.received).toBe(newRelease.length);

		await eventually(() => expect(fake.exits).toEqual([0]));
		expect(fake.events.slice(-2)).toEqual([
			"stopped",
			`relaunch ${executable} ${JSON.stringify({ [RESTARTED_FROM]: String(OUR_PID) })}`,
		]);
		expect(existsSync(fake.lockPath)).toBe(false);
	});

	test("a download that doesn't match its checksum changes nothing and doesn't stop", async () => {
		const executable = join(tempFolder(), "ultrasonics-linux-arm64");
		writeFileSync(executable, "old release");
		const fake = fakeSystem({
			platform: "linux",
			execPath: executable,
			serve: {
				[`${base}/${CHECKSUMS_FILE}`]: `${"0".repeat(64)}  ultrasonics-linux-arm64\n`,
				[`${base}/ultrasonics-linux-arm64`]: newRelease,
			},
		});
		await run(fake);
		const result = await fake.booted[0]?.selfUpdater?.install({ version: "2.0.0-beta.6", tag });
		expect(result?.ok).toBe(false);
		expect(fake.booted[0]?.selfUpdater?.progress()).toBeNull();
		expect(readFileSync(executable, "utf8")).toBe("old release");
		await Bun.sleep(600);
		expect(fake.exits).toEqual([]);
	});

	// Windows ignores a folder's read-only mode.
	test.skipIf(process.platform === "win32")(
		"an app in a folder it can't write to says to move it to Applications",
		async () => {
			const folder = tempFolder();
			const executable = join(folder, "ultrasonics-linux-arm64");
			writeFileSync(executable, "old release");
			chmodSync(folder, 0o555);
			try {
				const fake = fakeSystem({
					platform: "linux",
					execPath: executable,
					serve: {
						[`${base}/${CHECKSUMS_FILE}`]: `${sha}  ultrasonics-linux-arm64\n`,
						[`${base}/ultrasonics-linux-arm64`]: newRelease,
					},
				});
				await run(fake);
				const result = await fake.booted[0]?.selfUpdater?.install({ version: "2.0.0-beta.6", tag });
				expect(result).toMatchObject({
					ok: false,
					message: expect.stringContaining("Applications"),
				});
				expect(readFileSync(executable, "utf8")).toBe("old release");
			} finally {
				chmodSync(folder, 0o755);
			}
		},
	);

	test("the restarted app waits for the old one to exit, and opens no browser", async () => {
		const old = 999;
		const alive = [OUR_PID, old];
		const fake = fakeSystem({
			env: { [RESTARTED_FROM]: String(old) },
			alive,
			whileWaiting: () => void alive.pop(),
		});
		await run(fake);
		expect(fake.events[0]).toBe("sleep 200");
		expect(fake.events.some((event) => event.startsWith("spawn open"))).toBe(false);
		expect(fake.booted[0]?.env).not.toHaveProperty(RESTARTED_FROM);
		expect(existsSync(fake.lockPath)).toBe(true);
	});
});

test("the tray starts once listening, after the browser opens, with the build's tray worker", async () => {
	const fake = fakeSystem({ tray: true });
	await run(fake);
	expect(fake.events).toEqual([
		"boot",
		"listening",
		`spawn ${openerFor("darwin", OUR_URL).join(" ")}`,
		`tray start ${TRAY_WORKER}`,
	]);
});

test("the tray's Open opens the browser on the running server", async () => {
	const fake = fakeSystem({ tray: true });
	await run(fake);
	fake.trayHandlers()?.onOpen();
	expect(fake.events.at(-1)).toBe(`spawn ${openerFor("darwin", OUR_URL).join(" ")}`);
});

test("the tray's Exit, chosen twice, drains once, then removes the lock file and the tray before exiting 0", async () => {
	const fake = fakeSystem({ tray: true });
	await run(fake);
	const handlers = fake.trayHandlers();
	handlers?.onExit("Exit ultrasonics");
	handlers?.onExit("Exit ultrasonics");
	await Bun.sleep(0);
	expect(fake.events.slice(-2)).toEqual(["stopped", "tray stop"]);
	expect(existsSync(fake.lockPath)).toBe(false);
	expect(fake.exits).toEqual([]);

	fake.removeTray();
	await Bun.sleep(0);
	expect(fake.exits).toEqual([0]);
	expect(log(fake)).toContain("Received Exit ultrasonics; stopping");
});

test("an uncaught error is logged and exits 1", async () => {
	const fake = fakeSystem();
	await run(fake);
	const error = new Error("boom");
	fake.crash(error);
	expect(log(fake)).toContain(error.stack ?? "");
	expect(fake.exits).toEqual([1]);
});

test.each([
	["linux", true],
	["darwin", false],
	["win32", false],
] as const)("on %s the log is echoed to the terminal: %p", async (platform, echoed) => {
	// A Windows home on this host would be a relative path, so the data folder is given instead.
	const fake = fakeSystem({ platform, env: { DATA_DIR: tempFolder() } });
	await run(fake);
	expect(log(fake)).toContain("booting");
	expect(fake.printed.includes("booting")).toBe(echoed);
});

/** The data folder a fake system resolves, made ready for a lock file before the app starts. */
function tempFolderFor(fake: ReturnType<typeof fakeSystem>): string {
	mkdirSync(fake.folder, { recursive: true });
	return fake.folder;
}

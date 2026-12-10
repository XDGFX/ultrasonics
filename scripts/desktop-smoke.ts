// The single-file build's smoke test (ADR-0044): `bun scripts/desktop-smoke.ts <binary> <version>`,
// from a checkout with its dependencies installed. Not a `*.test.ts`, because it needs a compiled
// binary. The binary is copied to an empty folder first, so nothing beside the checkout can help it,
// and started with no `DATA_DIR` and its home in the scratch folder, so it finds its own data folder.
// On macOS `<binary>` is `ultrasonics.app`: the checks run its binary, then launch the app itself.
import {
	chmodSync,
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { basename, delimiter, join } from "node:path";
import type { z } from "zod";
import { BUNDLE_ID, EXECUTABLE } from "../packages/desktop/scripts/info-plist.ts";
import { QUIT_EVENT_REASON } from "../packages/desktop/src/mac-menu-bar.ts";
import { alreadyRunningLine } from "../packages/desktop/src/start-desktop.ts";
import { Applet, InstanceInfo, RunNowResult, RunSummary } from "../packages/server/src/api.ts";
import { LISTENING } from "../packages/server/src/boot.ts";
import { DEFAULT_PORT } from "../packages/server/src/default-port.ts";
import { FOREIGN_HOST_MESSAGE } from "../packages/server/src/host-check.ts";

function argumentsOrUsage(): [binary: string, expectedVersion: string] {
	const [binary, expectedVersion] = process.argv.slice(2);
	if (!binary || !expectedVersion) {
		console.error("Usage: bun scripts/desktop-smoke.ts <binary> <version>");
		process.exit(2);
	}
	return [binary, expectedVersion];
}
const [binary, expectedVersion] = argumentsOrUsage();

const repoRoot = join(import.meta.dir, "..");
const fixtures = join(repoRoot, "packages/plugins/local-playlists/test/fixtures/playlists");
const scratch = mkdtempSync(join(tmpdir(), "ultrasonics-desktop-smoke-"));
const folder = join(scratch, "app");
const home = join(scratch, "home");
const localAppData = join(home, "AppData", "Local");
// Written out per OS, rather than taken from the desktop package, so a wrong folder fails here.
const dataDir =
	process.platform === "win32"
		? join(localAppData, "ultrasonics")
		: process.platform === "darwin"
			? join(home, "Library", "Application Support", "ultrasonics")
			: join(home, ".local", "share", "ultrasonics");
const logFile = join(dataDir, "logs", "ultrasonics.log");
const lockFile = join(dataDir, "ultrasonics.lock");

// Ahead of the real `open` and `xdg-open` on the binary's `PATH`, so a run opens no browser and
// records each address it would have opened. Windows' opener is a system program, so not there.
const openers = join(scratch, "bin");
const opened = join(scratch, "opened");

class CheckFailed extends Error {}

function expectThat(condition: unknown, message: string): asserts condition {
	if (!condition) throw new CheckFailed(message);
}

/** Polls `probe` until it answers, for up to `seconds`. */
async function eventually<T>(what: string, seconds: number, probe: () => Promise<T | undefined>) {
	const deadline = Date.now() + seconds * 1000;
	for (;;) {
		const answer = await probe();
		if (answer !== undefined) return answer;
		expectThat(Date.now() < deadline, `waited ${seconds} s for ${what}`);
		await Bun.sleep(50);
	}
}

function freePort(): Promise<number> {
	return new Promise((done, fail) => {
		const server = createServer();
		server.once("error", fail);
		server.listen(0, "127.0.0.1", () => {
			const address = server.address();
			const port = typeof address === "object" && address ? address.port : 0;
			server.close(() => done(port));
		});
	});
}

async function read<T extends z.ZodType>(
	response: Response,
	schema: T,
	status = 200,
): Promise<z.output<T>> {
	const body = await response.text();
	expectThat(
		response.status === status,
		`${response.url} answered ${response.status}, not ${status}: ${body}`,
	);
	return schema.parse(JSON.parse(body));
}

/**
 * The binary's environment: its home in the scratch folder, no `DATA_DIR` and no `PORT`, so it
 * finds its own data folder and port, then `env`.
 */
function environment(env: Record<string, string> = {}): Record<string, string | undefined> {
	const { DATA_DIR: _, XDG_DATA_HOME: __, PORT: ___, ...inherited } = process.env;
	return {
		...inherited,
		HOME: home,
		USERPROFILE: home,
		LOCALAPPDATA: localAppData,
		PATH: `${openers}${delimiter}${inherited.PATH ?? ""}`,
		...env,
	};
}

/** Every address the binary has asked the opener for. */
function openedAddresses(): string[] {
	return existsSync(opened) ? readFileSync(opened, "utf8").trim().split("\n") : [];
}

/**
 * Starts the copied binary and waits for it to answer: on its own default port, 5200, unless `env`
 * sets `PORT`.
 */
async function start(copy: string, env: Record<string, string> = {}) {
	const port = Number(env.PORT ?? DEFAULT_PORT);
	const origin = `http://127.0.0.1:${port}`;
	let output = "";
	const child = Bun.spawn([copy], {
		cwd: folder,
		env: environment(env),
		stdout: "pipe",
		stderr: "pipe",
	});
	for (const stream of [child.stdout, child.stderr]) {
		void (async () => {
			const decoder = new TextDecoder();
			for await (const chunk of stream) output += decoder.decode(chunk, { stream: true });
		})();
	}
	await eventually("the server to answer", 60, async () => {
		expectThat(child.exitCode === null, `the binary exited ${child.exitCode}:\n${output}`);
		return fetch(`${origin}/api/instance`).then(
			() => true,
			() => undefined,
		);
	});
	return { child, port, output: () => output, ...client(origin) };
}
type Started = Awaited<ReturnType<typeof start>>;

/** Requests to the server at `origin`. */
function client(origin: string) {
	return {
		origin,
		get: (path: string, headers?: Record<string, string>) =>
			fetch(`${origin}${path}`, headers ? { headers } : {}),
		post: (path: string, body?: unknown) =>
			fetch(`${origin}${path}`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				...(body === undefined ? {} : { body: JSON.stringify(body) }),
			}),
	};
}
type Client = ReturnType<typeof client>;

/** Sends `SIGTERM` and checks the binary drains and exits 0. */
async function stop(server: Started) {
	server.child.kill("SIGTERM");
	const exited = await Promise.race([server.child.exited, Bun.sleep(15_000).then(() => "hung")]);
	if (exited === "hung") server.child.kill("SIGKILL");
	expectThat(exited === 0, `SIGTERM ended the binary with ${exited}:\n${server.output()}`);
}

async function serves(server: Started) {
	const instance = await read(await server.get("/api/instance"), InstanceInfo);
	expectThat(
		instance.version === expectedVersion,
		`the binary reports version ${instance.version}, not ${expectedVersion}`,
	);

	const ui = await server.get("/");
	const html = await ui.text();
	expectThat(
		ui.status === 200 && (ui.headers.get("Content-Type") ?? "").startsWith("text/html"),
		`GET / answered ${ui.status} ${ui.headers.get("Content-Type")}, not the UI`,
	);
	const asset = html.match(/\/assets\/[^"]+\.js/)?.[0];
	expectThat(asset, "the UI's index.html names no script asset");
	const script = await server.get(asset);
	expectThat(script.status === 200, `GET ${asset} answered ${script.status}`);
	const route = await server.get("/applets");
	expectThat(route.status === 200, `GET /applets (a UI route) answered ${route.status}`);
}

/** Creates a `local-playlists` → `log-tracks` applet and starts it, returning the run's id. */
async function startsARun(server: Client): Promise<string> {
	const applet = await read(
		await server.post("/api/applets", {
			name: "smoke",
			enabled: true,
			definition: {
				inputs: [{ plugin: "local-playlists", settings: { dir: fixtures } }],
				modifiers: [],
				outputs: [{ plugin: "log-tracks", settings: {} }],
			},
		}),
		Applet,
		201,
	);
	const started = await read(await server.post(`/api/applets/${applet.id}/run`), RunNowResult, 202);
	expectThat(started.kind === "started", `run now answered ${started.kind}`);
	return started.runId;
}

/** Waits for the run to end, and returns how. */
function runEnds(server: Client, runId: string) {
	return eventually("the run to end", 60, async () => {
		const run = await read(await server.get(`/api/runs/${runId}`), RunSummary);
		return run.status === "running" ? undefined : run.status;
	});
}

async function runsAnApplet(server: Started) {
	const status = await runEnds(server, await startsARun(server));
	expectThat(status === "succeeded", `the run ended ${status}:\n${server.output()}`);
}

/** The runner's address on its network, which only a server open to the network answers on. */
function networkAddress(): string {
	const address = Object.values(networkInterfaces())
		.flat()
		.find((entry) => entry && !entry.internal && entry.family === "IPv4")?.address;
	expectThat(address, "the runner has no network address to try");
	return address;
}

/** The status `/api/instance` answers on the runner's network address, or `refused`. */
function statusOnNetwork(server: Started): Promise<number | "refused"> {
	return fetch(`http://${networkAddress()}:${server.port}/api/instance`).then(
		(response) => response.status,
		() => "refused",
	);
}

/** ADR-0045 §6: listening on this computer only, it refuses a foreign `Host` and the network. */
async function keepsToThisComputer(server: Started) {
	const foreign = await server.get("/api/instance", { Host: "evil.example" });
	const body = await foreign.text();
	expectThat(
		foreign.status === 403 && body === FOREIGN_HOST_MESSAGE,
		`a foreign Host answered ${foreign.status} ${body}, not 403`,
	);
	const onNetwork = await statusOnNetwork(server);
	expectThat(onNetwork === "refused", `the network address answered ${onNetwork}`);
}

const checks: [string, (copy: string) => Promise<void>][] = [
	[
		"first start: serves the API and the UI on 127.0.0.1:5200 only, runs an applet in a plugin worker, stops on SIGTERM",
		async (copy) => {
			const server = await start(copy);
			try {
				await serves(server);
				await keepsToThisComputer(server);
				await runsAnApplet(server);
			} finally {
				await stop(server);
			}
			const unpacked = readdirSync(join(dataDir, "app"));
			expectThat(unpacked.length === 1, `the data folder holds ${unpacked.length} unpacked builds`);
		},
	],
	[
		"the data folder holds the log and the lock; a second start opens the browser on the first and exits 0",
		async (copy) => {
			// The first check opened the same address, on the same default port.
			rmSync(opened, { force: true });
			const server = await start(copy);
			const url = `${server.origin}/`;
			try {
				expectThat(existsSync(logFile), `no log file at ${logFile}`);
				const lock = JSON.parse(readFileSync(lockFile, "utf8"));
				expectThat(
					lock.pid === server.child.pid && lock.url === url,
					`the lock file holds ${JSON.stringify(lock)}, not pid ${server.child.pid} and ${url}`,
				);
				if (process.platform !== "win32") {
					await eventually("the browser to open", 5, async () =>
						openedAddresses().includes(url) ? true : undefined,
					);
				}

				const listened = () =>
					readFileSync(logFile, "utf8")
						.split("\n")
						.filter((line) => line.includes(LISTENING)).length;
				const listenedBefore = listened();
				const second = Bun.spawn([copy], {
					cwd: folder,
					env: environment(),
					stdout: "ignore",
					stderr: "ignore",
				});
				const exited = await Promise.race([second.exited, Bun.sleep(5_000).then(() => "hung")]);
				if (exited === "hung") second.kill("SIGKILL");
				expectThat(exited === 0, `the second start ended with ${exited}, not 0 within 5 s`);
				const log = readFileSync(logFile, "utf8");
				expectThat(
					log.includes(alreadyRunningLine(url)),
					`the log doesn't say the second start found the first:\n${log}`,
				);
				expectThat(listened() === listenedBefore, `a second server listened:\n${log}`);
				if (process.platform !== "win32") {
					// The opener can outlive the second start.
					await eventually("the browser to open again", 5, async () =>
						openedAddresses().filter((address) => address === url).length === 2 ? true : undefined,
					);
				}
			} finally {
				await stop(server);
			}
			expectThat(!existsSync(lockFile), "the lock file is still there after the stop");
		},
	],
	[
		"restart on the same data with HOST=0.0.0.0: answers on the network",
		async (copy) => {
			const server = await start(copy, { HOST: "0.0.0.0", PORT: String(await freePort()) });
			try {
				await serves(server);
				const onNetwork = await statusOnNetwork(server);
				expectThat(onNetwork === 200, `the network address answered ${onNetwork}, not 200`);
			} finally {
				await stop(server);
			}
		},
	],
];

/** The copied `ultrasonics.app`, when the smoke test was given one. */
const app = binary.endsWith(".app") ? join(folder, basename(binary)) : undefined;

function isRunning(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

/** Sends the app the quit Apple event, which logout sends too, and checks it was answered. */
function sendQuitEvent() {
	const quit = Bun.spawnSync(
		[
			"osascript",
			"-e",
			"with timeout of 20 seconds",
			"-e",
			`tell application id "${BUNDLE_ID}" to quit`,
			"-e",
			"end timeout",
		],
		{ stderr: "pipe" },
	);
	expectThat(quit.exitCode === 0, `the quit Apple event failed: ${quit.stderr.toString()}`);
}

/** Launches the app through LaunchServices, as a double-click in Finder does. */
function openApp(bundle: string, options: string[] = []) {
	const env = environment();
	const launch = Bun.spawnSync(
		[
			"/usr/bin/open",
			...options,
			...["HOME", "PATH"].flatMap((name) => ["--env", `${name}=${env[name]}`]),
			bundle,
		],
		{ stderr: "pipe" },
	);
	expectThat(launch.exitCode === 0, `open failed: ${launch.stderr.toString()}`);
}

if (app)
	checks.push(
		[
			"macOS: the bundle's ad-hoc signature verifies",
			async () => {
				const verify = Bun.spawnSync(["codesign", "--verify", "--deep", "--strict", app], {
					stderr: "pipe",
				});
				expectThat(verify.exitCode === 0, `codesign: ${verify.stderr.toString()}`);
			},
		],
		[
			"macOS: opened with open, opened again opens the browser on it, a quit Apple event drains a run and stops it; restarted, the run isn't interrupted, and a quit Apple event exits 0",
			async (copy) => {
				const server = client(`http://127.0.0.1:${DEFAULT_PORT}`);
				const url = `${server.origin}/`;
				const openedBefore = openedAddresses().filter((address) => address === url).length;
				const openedTimes = (times: number) => async () =>
					openedAddresses().filter((address) => address === url).length === openedBefore + times
						? true
						: undefined;

				openApp(app, ["-n"]);
				await eventually("the app to answer", 60, async () =>
					server.get("/api/instance").then(
						() => true,
						() => undefined,
					),
				);
				const { pid } = await eventually("the lock file", 5, async () =>
					existsSync(lockFile) ? JSON.parse(readFileSync(lockFile, "utf8")) : undefined,
				);
				await eventually("the browser to open", 5, openedTimes(1));
				// LaunchServices sends the running app a reopen event rather than starting a second.
				openApp(app);
				await eventually("a reopen to open the browser again", 5, openedTimes(2));

				const runId = await startsARun(server);
				sendQuitEvent();
				await eventually("the app to exit", 15, async () => (isRunning(pid) ? undefined : true));
				expectThat(!existsSync(lockFile), "the lock file is still there after the quit");
				const log = readFileSync(logFile, "utf8");
				expectThat(
					log.includes(`Received ${QUIT_EVENT_REASON}; stopping`),
					`the log doesn't show the quit event's stop:\n${log}`,
				);

				// Its own binary as a child this time, so its exit code can be read.
				const restarted = await start(copy);
				const status = await runEnds(restarted, runId);
				expectThat(status === "succeeded", `after the restart the run is ${status}`);
				sendQuitEvent();
				const exited = await Promise.race([
					restarted.child.exited,
					Bun.sleep(15_000).then(() => "hung"),
				]);
				if (exited === "hung") restarted.child.kill("SIGKILL");
				expectThat(
					exited === 0,
					`the quit event ended the app with ${exited}:\n${restarted.output()}`,
				);
			},
		],
	);

let failed = false;
try {
	mkdirSync(folder);
	let copy = join(folder, basename(binary));
	if (app) {
		// ditto keeps the bundle's signature intact.
		Bun.spawnSync(["ditto", binary, app]);
		copy = join(app, "Contents", "MacOS", EXECUTABLE);
	} else copyFileSync(binary, copy);
	mkdirSync(openers);
	for (const name of ["open", "xdg-open"]) {
		writeFileSync(join(openers, name), `#!/bin/sh\nprintf '%s\\n' "$1" >> '${opened}'\n`);
		chmodSync(join(openers, name), 0o755);
	}
	for (const [name, check] of checks) {
		try {
			await check(copy);
			console.log(`ok   ${name}`);
		} catch (error) {
			if (!(error instanceof CheckFailed)) throw error;
			failed = true;
			console.log(`FAIL ${name}\n     ${error.message.replaceAll("\n", "\n     ")}`);
			break;
		}
	}
} finally {
	rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
process.exit(failed ? 1 : 0);

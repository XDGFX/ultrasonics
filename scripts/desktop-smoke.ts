// The single-file build's smoke test (ADR-0044): `bun scripts/desktop-smoke.ts <binary> <version>`,
// from a checkout with its dependencies installed. Not a `*.test.ts`, because it needs a compiled
// binary. The binary is copied to an empty folder first, so nothing beside the checkout can help it.
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { z } from "zod";
import { Applet, InstanceInfo, RunNowResult, RunSummary } from "../packages/server/src/api.ts";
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
const dataDir = join(scratch, "data");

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
 * Starts the copied binary on the smoke's data folder and waits for it to answer: on its own
 * default port, 5200, unless `env` sets `PORT`.
 */
async function start(copy: string, env: Record<string, string> = {}) {
	const origin = `http://127.0.0.1:${env.PORT ?? DEFAULT_PORT}`;
	let output = "";
	const child = Bun.spawn([copy], {
		cwd: folder,
		env: { ...process.env, DATA_DIR: dataDir, ...env },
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
	return {
		child,
		port: new URL(origin).port,
		output: () => output,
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
type Started = Awaited<ReturnType<typeof start>>;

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

async function runsAnApplet(server: Started) {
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
	const status = await eventually("the run to end", 60, async () => {
		const run = await read(await server.get(`/api/runs/${started.runId}`), RunSummary);
		return run.status === "running" ? undefined : run.status;
	});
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

let failed = false;
try {
	const copy = join(folder, basename(binary));
	mkdirSync(folder);
	copyFileSync(binary, copy);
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

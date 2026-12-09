// Spike only (spike/bare-metal): smoke tests a server started without Docker.
//   bun scripts/spike/bare-metal-smoke.ts <label> <command> [args...]
// Starts the command twice on one fresh data directory (a cold first run, then a warm restart),
// checks the API and the UI answer, runs one local-playlists -> log-tracks applet on the fixture
// folder, stops the server and reports the times.
import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const [label, ...command] = process.argv.slice(2);
if (!label || command.length === 0) {
	console.error("Usage: bun scripts/spike/bare-metal-smoke.ts <label> <command> [args...]");
	process.exit(2);
}

const repoRoot = resolve(import.meta.dir, "..", "..");
const fixtures = join(repoRoot, "packages/plugins/local-playlists/test/fixtures/playlists");
const dataDir = mkdtempSync(join(tmpdir(), "ultrasonics-bare-metal-"));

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

function check(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

interface Started {
	origin: string;
	child: ReturnType<typeof Bun.spawn>;
	startMs: number;
	output: () => string;
}

async function start(): Promise<Started> {
	const port = await freePort();
	const began = performance.now();
	let output = "";
	const child = Bun.spawn(command, {
		env: {
			...process.env,
			ENCRYPTION_KEY: "auto",
			AUTH_SOURCE: "bootstrapped",
			DATA_DIR: dataDir,
			PORT: String(port),
			UPDATE_CHECK: "off",
		},
		stdout: "pipe",
		stderr: "pipe",
	});
	for (const stream of [child.stdout, child.stderr]) {
		void (async () => {
			const decoder = new TextDecoder();
			for await (const chunk of stream as ReadableStream<Uint8Array>) {
				const text = decoder.decode(chunk);
				output += text;
				process.stdout.write(`    | ${text.replaceAll("\n", "\n    | ")}\n`);
			}
		})();
	}
	const origin = `http://127.0.0.1:${port}`;
	const deadline = Date.now() + 60_000;
	for (;;) {
		if (child.exitCode !== null)
			throw new Error(`the server exited ${child.exitCode} before answering:\n${output}`);
		const ok = await fetch(`${origin}/api/instance`).then(
			(response) => response.ok,
			() => false,
		);
		if (ok) break;
		check(Date.now() < deadline, `the server did not answer in 60 s:\n${output}`);
		await Bun.sleep(25);
	}
	return { origin, child, startMs: Math.round(performance.now() - began), output: () => output };
}

async function stop(server: Started): Promise<number | null> {
	server.child.kill("SIGTERM");
	const exited = await Promise.race([server.child.exited, Bun.sleep(15_000).then(() => "hung")]);
	if (exited === "hung") {
		server.child.kill("SIGKILL");
		return null;
	}
	return server.child.exitCode;
}

async function json(response: Response, status: number) {
	const body = await response.text();
	check(response.status === status, `${response.url} answered ${response.status}: ${body}`);
	return JSON.parse(body);
}

const post = (origin: string, path: string, body?: unknown) =>
	fetch(`${origin}${path}`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		...(body === undefined ? {} : { body: JSON.stringify(body) }),
	});

const results: Record<string, unknown> = { label, os: process.platform, arch: process.arch };
let failed = false;
try {
	const cold = await start();
	results.coldStartMs = cold.startMs;
	try {
		const instance = await json(await fetch(`${cold.origin}/api/instance`), 200);
		results.version = instance.version;

		const ui = await fetch(`${cold.origin}/`);
		const html = await ui.text();
		check(
			ui.status === 200 && (ui.headers.get("Content-Type") ?? "").startsWith("text/html"),
			`GET / answered ${ui.status} ${ui.headers.get("Content-Type")}, not the UI`,
		);
		const asset = html.match(/\/assets\/[^"]+\.js/)?.[0];
		check(asset, "the UI's index.html names no script asset");
		const script = await fetch(`${cold.origin}${asset}`);
		check(script.status === 200, `GET ${asset} answered ${script.status}`);
		const deepLink = await fetch(`${cold.origin}/applets`);
		check(deepLink.status === 200, `GET /applets (an SPA route) answered ${deepLink.status}`);
		results.ui = "served";

		const applet = await json(
			await post(cold.origin, "/api/applets", {
				name: "smoke",
				enabled: true,
				definition: {
					inputs: [{ plugin: "local-playlists", settings: { dir: fixtures } }],
					modifiers: [],
					outputs: [{ plugin: "log-tracks", settings: {} }],
				},
			}),
			201,
		);
		const started = await json(await post(cold.origin, `/api/applets/${applet.id}/run`), 202);
		check(started.kind === "started", `run now answered ${started.kind}`);
		const runBegan = performance.now();
		const deadline = Date.now() + 60_000;
		let run: { status: string };
		for (;;) {
			run = await json(await fetch(`${cold.origin}/api/runs/${started.runId}`), 200);
			if (run.status !== "running") break;
			check(Date.now() < deadline, "the run did not end in 60 s");
			await Bun.sleep(50);
		}
		results.runMs = Math.round(performance.now() - runBegan);
		results.runStatus = run.status;
		if (run.status !== "succeeded") {
			const events = await fetch(`${cold.origin}/api/runs/${started.runId}/events`, {
				signal: AbortSignal.timeout(3000),
			})
				.then((response) => response.text())
				.catch((error) => `(no events: ${error})`);
			console.log(`the run's events:\n${events.slice(0, 4000)}`);
			results.runEvents = events.slice(0, 1500);
		}
		check(run.status === "succeeded", `the run ended ${run.status}`);
	} finally {
		results.coldStopExit = await stop(cold);
	}

	const warm = await start();
	results.warmStartMs = warm.startMs;
	results.warmStopExit = await stop(warm);
} catch (error) {
	failed = true;
	results.error = error instanceof Error ? error.message.slice(0, 2000) : String(error);
} finally {
	rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}

const line = JSON.stringify(results);
console.log(`SMOKE ${line}`);
if (process.env.GITHUB_STEP_SUMMARY) {
	appendFileSync(
		process.env.GITHUB_STEP_SUMMARY,
		`### ${label} (${process.platform})\n\n\`\`\`json\n${JSON.stringify(results, null, 2)}\n\`\`\`\n`,
	);
}
process.exit(failed ? 1 : 0);

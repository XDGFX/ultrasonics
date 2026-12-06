// The image's smoke test (spec #276): `bun scripts/image-smoke.ts <image> <version>`, from a
// checkout with its dependencies installed and Docker running. Not a `*.test.ts`, because it needs
// Docker. Data directories are named volumes, so their ownership is real on macOS too.
import { Database } from "bun:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { officialPlugins } from "../packages/registry/src/index.ts";
import {
	Applet,
	AppletListing,
	InstanceInfo,
	PluginInfo,
	RunNowResult,
	RunSummary,
	V1ImportReport,
} from "../packages/server/src/api.ts";
import { DATABASE_FILE, V1_DATABASE_FILE } from "../packages/server/src/configuration.ts";
import { V1_UPGRADE_NOTICE } from "../packages/server/src/v1-upgrade.ts";

/** Decision 6's budget for the uncompressed image, on each architecture. */
const SIZE_BUDGET_BYTES = 400_000_000;
/** The user the server runs as when `PUID` and `PGID` say nothing. */
const DEFAULT_USER = "1000";
const CONFIGURED = { ENCRYPTION_KEY: "auto", AUTH_SOURCE: "bootstrapped" };

function argumentsOrUsage(): [image: string, expectedVersion: string] {
	const [image, expectedVersion] = process.argv.slice(2);
	if (!image || !expectedVersion) {
		console.error("Usage: bun scripts/image-smoke.ts <image> <version>");
		process.exit(2);
	}
	return [image, expectedVersion];
}
const [image, expectedVersion] = argumentsOrUsage();

const repoRoot = join(import.meta.dir, "..");
const prefix = `ultrasonics-smoke-${randomBytes(4).toString("hex")}`;
const containers: string[] = [];
const volumes: string[] = [];
const scratch = mkdtempSync(join(tmpdir(), "ultrasonics-smoke-"));

class CheckFailed extends Error {}

function expectThat(condition: boolean, message: string): asserts condition {
	if (!condition) throw new CheckFailed(message);
}

/** Set by a signal, so the check in flight fails at its next docker command and cleans up. */
let interrupted = false;

async function docker(...args: string[]) {
	if (interrupted) throw new CheckFailed("interrupted");
	return dockerUnchecked(args);
}

async function dockerUnchecked(args: string[]) {
	const child = Bun.spawn(["docker", ...args], { stdout: "pipe", stderr: "pipe" });
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	return { stdout: stdout.trim(), stderr: stderr.trim(), exitCode };
}

/** A docker command that must succeed, answering its output. */
async function dockerOk(...args: string[]): Promise<string> {
	const result = await docker(...args);
	expectThat(
		result.exitCode === 0,
		`docker ${args.join(" ")} exited ${result.exitCode}: ${result.stderr}`,
	);
	return result.stdout;
}

/** Retries `probe` until it answers something, failing with `waitingFor` after `seconds`. */
async function eventually<T>(
	waitingFor: string,
	seconds: number,
	probe: () => Promise<T | undefined>,
): Promise<T> {
	const deadline = Date.now() + seconds * 1000;
	for (;;) {
		const found = await probe();
		if (found !== undefined) return found;
		expectThat(Date.now() < deadline, `gave up after ${seconds} s waiting for ${waitingFor}`);
		await Bun.sleep(250);
	}
}

/** A fresh named volume, which Docker creates empty and root-owned like a bind mount it made. */
async function dataVolume(): Promise<string> {
	const name = `${prefix}-data-${volumes.length}`;
	volumes.push(name);
	await dockerOk("volume", "create", name);
	return name;
}

/** Runs one command in the image as root on `volume`, past the entrypoint, and answers its output. */
const onVolume = (volume: string, command: string, ...args: string[]) =>
	dockerOk("run", "--rm", "-v", `${volume}:/config`, "--entrypoint", command, image, ...args);

interface RunOptions {
	volume: string;
	env?: Record<string, string>;
	/** Further `docker run` options, before the image. */
	options?: string[];
}

function runArguments(name: string, { volume, env = {}, options = [] }: RunOptions): string[] {
	return [
		"--name",
		name,
		"-v",
		`${volume}:/config`,
		...Object.entries(env).flatMap(([key, value]) => ["-e", `${key}=${value}`]),
		...options,
		image,
	];
}

function containerName(): string {
	const name = `${prefix}-${containers.length}`;
	containers.push(name);
	return name;
}

/** Starts the server and waits for it to answer, failing with its log if it exits first. */
async function start(run: RunOptions) {
	const name = containerName();
	await dockerOk("run", "-d", "-p", "127.0.0.1::5000", ...runArguments(name, run));
	const address = await dockerOk("port", name, "5000/tcp");
	const origin = `http://${address.split("\n")[0]}`;
	const inspect = (format: string) => dockerOk("inspect", "-f", format, name);

	await eventually("the server to answer", 60, async () => {
		const running = await inspect("{{.State.Running}}");
		if (running !== "true") {
			const logs = await docker("logs", name);
			throw new CheckFailed(`the server exited before answering:\n${logs.stdout}\n${logs.stderr}`);
		}
		return fetch(`${origin}/api/instance`).then(
			() => true,
			() => undefined,
		);
	});

	return {
		name,
		inspect,
		get: (path: string) => fetch(`${origin}${path}`),
		post: (path: string, body?: unknown) =>
			fetch(`${origin}${path}`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				...(body === undefined ? {} : { body: JSON.stringify(body) }),
			}),
		/** Runs a command inside the container and answers its output. */
		exec: (...command: string[]) => dockerOk("exec", name, ...command),
		/** The user id the server process, PID 1, runs as. */
		serverUser: () => dockerOk("exec", name, "stat", "-c", "%u", "/proc/1"),
	};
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

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** The SHA-256 of v1's database as it now is on `volume`. */
async function v1DatabaseHash(volume: string): Promise<string> {
	const line = await onVolume(volume, "sha256sum", `/config/${V1_DATABASE_FILE}`);
	return line.split(/\s+/)[0] ?? "";
}

async function firstRun() {
	const volume = await dataVolume();
	expectThat(
		(await onVolume(volume, "stat", "-c", "%u:%g", "/config")) === "0:0",
		"the fresh data directory is not root-owned, so this check would prove nothing",
	);
	const server = await start({ volume, env: CONFIGURED });

	const instance = await read(await server.get("/api/instance"), InstanceInfo);
	expectThat(
		instance.version === expectedVersion,
		`the server reports version ${instance.version}, not ${expectedVersion}`,
	);
	const applets = await read(await server.get("/api/applets"), z.array(AppletListing));
	expectThat(applets.length === 0, `a first run lists ${applets.length} applets`);

	const ui = await server.get("/");
	const contentType = ui.headers.get("Content-Type") ?? "";
	expectThat(
		ui.status === 200 && contentType.startsWith("text/html"),
		`GET / answered ${ui.status} ${contentType}, not the UI`,
	);

	const plugins = await read(await server.get("/api/plugins"), z.array(PluginInfo));
	const listed = plugins.map((plugin) => plugin.name).sort();
	const official = Object.keys(officialPlugins).sort();
	expectThat(
		listed.join() === official.join(),
		`GET /api/plugins lists ${listed.join(", ")}; the registry holds ${official.join(", ")}`,
	);

	const user = await server.serverUser();
	expectThat(user === DEFAULT_USER, `the server runs as user ${user}, not ${DEFAULT_USER}`);
	const owner = await server.exec("stat", "-c", "%u", `/config/${DATABASE_FILE}`);
	expectThat(owner === DEFAULT_USER, `${DATABASE_FILE} is owned by user ${owner}`);

	// The image's first probe comes after one interval where Docker has no shorter start interval.
	await eventually("Docker to report the container healthy", 150, async () => {
		const health = await server.inspect("{{.State.Health.Status}}");
		expectThat(health !== "unhealthy", "Docker reports the container unhealthy");
		return health === "healthy" ? true : undefined;
	});
}

async function aRun() {
	const fixtures = join(repoRoot, "packages/plugins/local-playlists/test/fixtures");
	const server = await start({
		volume: await dataVolume(),
		env: CONFIGURED,
		options: ["-v", `${fixtures}:/fixtures:ro`],
	});

	const applet = await read(
		await server.post("/api/applets", {
			name: "smoke",
			enabled: true,
			definition: {
				inputs: [{ plugin: "local-playlists", settings: { dir: "/fixtures/playlists" } }],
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
	expectThat(status === "succeeded", `the run ended ${status}`);
}

async function v1Upgrade() {
	const volume = await dataVolume();
	const v1Path = join(scratch, V1_DATABASE_FILE);
	const v1 = new Database(v1Path);
	v1.run(readFileSync(join(repoRoot, "packages/v1-import/test/fixtures/v1-install.sql"), "utf8"));
	v1.close();
	const before = sha256(readFileSync(v1Path));

	const carrier = containerName();
	await dockerOk("create", ...runArguments(carrier, { volume }));
	await dockerOk("cp", v1Path, `${carrier}:/config/${V1_DATABASE_FILE}`);
	await dockerOk("rm", carrier);
	// As v1 left it: root's directory and root's file, whoever owned the copy's source.
	await onVolume(volume, "chown", "-R", "0:0", "/config");

	// As a v1 compose file starts it: neither required setting, and `PUID` and `PGID` passed blank.
	const refused = await docker(
		"run",
		...runArguments(containerName(), { volume, env: { PUID: "", PGID: "" } }),
	);
	expectThat(refused.exitCode !== 0, "the server started with neither required setting");
	expectThat(
		refused.stderr.includes(V1_UPGRADE_NOTICE),
		`the refusal does not carry the upgrade notice:\n${refused.stderr}`,
	);
	for (const setting of ["ENCRYPTION_KEY", "AUTH_SOURCE"]) {
		expectThat(
			refused.stderr.includes(`\n${setting}\n`),
			`the refusal does not list ${setting}:\n${refused.stderr}`,
		);
	}
	const files = await onVolume(volume, "ls", "-A", "/config");
	expectThat(!files.includes(DATABASE_FILE), `the refused start left ${DATABASE_FILE} behind`);
	expectThat(
		(await v1DatabaseHash(volume)) === before,
		"the refused start changed the v1 database",
	);

	const server = await start({ volume, env: CONFIGURED });
	const report = await read(await server.get("/api/instance/v1-import"), V1ImportReport.nullable());
	expectThat(report !== null, "the server booted on a v1 volume without importing it");
	expectThat(report.imported + report.skipped > 0, "the import's report accounts for no applet");
	expectThat((await v1DatabaseHash(volume)) === before, "the import changed the v1 database");
}

async function otherUsers() {
	const theirs = await dataVolume();
	await onVolume(theirs, "chown", "1234:1234", "/config");
	const asUser = await start({
		volume: theirs,
		env: CONFIGURED,
		options: ["--user", "1234:1234"],
	});
	const user = await asUser.serverUser();
	expectThat(user === "1234", `with --user 1234:1234 the server runs as user ${user}`);

	const asRoot = await start({ volume: await dataVolume(), env: { ...CONFIGURED, PUID: "0" } });
	const root = await asRoot.serverUser();
	expectThat(root === "0", `with PUID=0 the server runs as user ${root}`);

	const refused = await docker(
		"run",
		...runArguments(containerName(), { volume: await dataVolume(), env: { PUID: "me" } }),
	);
	expectThat(
		refused.exitCode !== 0 && refused.stderr.split("\n").length === 1,
		`PUID=me was not refused in one line: exit ${refused.exitCode}\n${refused.stderr}`,
	);
}

async function stopping() {
	const server = await start({ volume: await dataVolume(), env: CONFIGURED });
	// A server that ignored SIGTERM is killed at the end of the grace period, and exits 137.
	await dockerOk("stop", server.name);
	const exitCode = await server.inspect("{{.State.ExitCode}}");
	expectThat(exitCode === "0", `docker stop ended the server with exit code ${exitCode}`);
}

async function theImageItself() {
	const manifest = z
		.object({ packageManager: z.string() })
		.parse(JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")));
	const bun = await dockerOk("run", "--rm", "--entrypoint", "bun", image, "--version");
	expectThat(
		manifest.packageManager === `bun@${bun}`,
		`the image runs Bun ${bun}; package.json pins ${manifest.packageManager}`,
	);

	// What `docker images` shows. Under the containerd image store that counts the compressed layers
	// as well as the unpacked ones, so it is never below the uncompressed size the budget is for.
	const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`;
	const size = Number(await dockerOk("image", "inspect", "-f", "{{.Size}}", image));
	console.log(`    ${megabytes(size)}, of a ${megabytes(SIZE_BUDGET_BYTES)} budget`);
	expectThat(size <= SIZE_BUDGET_BYTES, `the image is ${megabytes(size)}, over its budget`);

	const find = (...expression: string[]) =>
		dockerOk("run", "--rm", "--entrypoint", "find", image, "/app", ...expression);
	const named = (...names: string[]) => [
		"(",
		...names.flatMap((name, index) => (index === 0 ? ["-name", name] : ["-o", "-name", name])),
		")",
	];
	const tools = await find("-path", "*/node_modules/*", ...named("@biomejs", "typescript", "vite"));
	expectThat(tools === "", `the image holds development tools:\n${tools}`);
	const tests = await find(
		"-name",
		"node_modules",
		"-prune",
		"-o",
		...named("*.test.ts", "test", "__snapshots__"),
		"-print",
	);
	expectThat(tests === "", `the image holds tests:\n${tests}`);
}

async function cleanUp() {
	try {
		if (containers.length > 0) await dockerUnchecked(["rm", "-f", "-v", ...containers]);
		if (volumes.length > 0) await dockerUnchecked(["volume", "rm", "-f", ...volumes]);
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
}

const checks: [name: string, check: () => Promise<void>][] = [
	["first run", firstRun],
	["a run", aRun],
	["the v1 upgrade", v1Upgrade],
	["other users", otherUsers],
	["stopping", stopping],
	["the image itself", theImageItself],
];

for (const signal of ["SIGINT", "SIGTERM"] as const) {
	process.on(signal, () => {
		interrupted = true;
	});
}

let failed = false;
try {
	for (const [name, check] of checks) {
		try {
			await check();
			console.log(`ok  ${name}`);
		} catch (error) {
			failed = true;
			console.error(`FAILED  ${name}`);
			console.error(error instanceof CheckFailed ? error.message : error);
			break;
		}
	}
} finally {
	await cleanUp();
}
process.exit(failed ? 1 : 0);

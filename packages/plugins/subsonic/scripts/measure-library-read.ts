// Measures the output's library read and match index against a generated library on the fake
// server, which runs in a child process so its memory isn't counted (spec #256, "Size"). Run by
// hand, never in CI: `bun scripts/measure-library-read.ts [songs]`.
//
// Under the container's limit the fake must run outside it, or its library is counted too:
// `--serve [songs]` runs the fake alone and prints its URL, and `--server <url> [songs]` measures
// against one already running. From the repo root, waiting for the first to print its URL:
//
//   docker run -d --name fake -v "$PWD":/w -w /w/packages/plugins/subsonic oven/bun:1.4.2-slim \
//     bun scripts/measure-library-read.ts --serve 250000
//   docker run --rm --memory 1g --network container:fake -v "$PWD":/w \
//     -w /w/packages/plugins/subsonic oven/bun:1.4.2-slim \
//     bun scripts/measure-library-read.ts --server "$(docker logs fake | head -1)" 250000
//   docker rm -f fake
//
// The fake adds six songs of its own, so `249994` makes a library of exactly 250,000. #306 has the
// figures measured on 2026-12-06.
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRunContext, type Plugin, RunPayload, type SongInput } from "@ultrasonics/plugin-sdk";
import { idSpace } from "../src/id-space.ts";
import subsonic from "../src/index.ts";
import {
	fakePassword,
	fakeUsername,
	generatedSong,
	startFakeSubsonic,
	taggedSong,
} from "../test/fake-subsonic.ts";

const count = Number(process.argv.at(-1)) || 100_000;

if (process.argv.includes("--serve")) {
	const server = startFakeSubsonic();
	for (let n = 0; n < count; n++) server.addSong(taggedSong(n));
	console.log(server.url);
} else {
	const given = process.argv.indexOf("--server");
	const child =
		given === -1
			? Bun.spawn(["bun", import.meta.path, "--serve", String(count)], { stdout: "pipe" })
			: undefined;
	const printed = await child?.stdout.getReader().read();
	const serverUrl = child
		? new TextDecoder().decode(printed?.value).trim()
		: String(process.argv[given + 1]);

	// Half the playlist carries the server's ids, and half is matched on its fields alone.
	const songs: SongInput[] = Array.from({ length: 1000 }, (_, i) => {
		const n = Math.floor((i * count) / 1000);
		const song = generatedSong(n);
		return i % 2 === 0
			? { title: "Carried by its id", artists: [], id: { [idSpace(serverUrl)]: song.id } }
			: {
					title: String(song.title),
					artists: [String(song.artist)],
					durationMs: Number(song.duration) * 1000,
				};
	});

	const plugin: Plugin = subsonic;
	const configDir = mkdtempSync(join(tmpdir(), "ultrasonics-subsonic-measure-"));
	const payload = RunPayload.parse({
		component: "outputs",
		appletId: "measure",
		runId: "measure",
		deadlineMs: Date.now() + 600_000,
		configDir,
		persistent: {},
		instance: plugin.instanceSettings.outputs?.parse({}),
		songs: { playlists: [{ name: "Measured", songs }] },
	});
	const context = createRunContext(
		payload,
		{
			credentials: async () =>
				plugin.auth?.fields.parse({ serverUrl, username: fakeUsername, secret: fakePassword }),
			log: (entry) => console.log(`${entry.level}: ${entry.message}`),
		},
		{ declaresAuth: true },
	);

	const baseline = process.memoryUsage.rss();
	const started = performance.now();
	const result = await plugin.run.outputs?.(context).finally(() => {
		child?.kill();
		rmSync(configDir, { recursive: true, force: true });
	});
	const seconds = (performance.now() - started) / 1000;
	// The kernel's own high-water mark, in kB. A timer can't sample it: none fires during the read.
	const peak = process.resourceUsage().maxRSS * 1024;

	const [written] = result?.playlists ?? [];
	const unmatched = written?.status === "written" ? written.unmatched.length : "n/a";
	const mib = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(0)} MiB`;
	console.log(`Library of ${count} songs; playlist of ${songs.length}, ${unmatched} unmatched`);
	console.log(`Whole output call: ${seconds.toFixed(1)} s`);
	console.log(`Resident memory: ${mib(baseline)} before, ${mib(peak)} at its peak`);
	// What a container's limit is held against, when the script runs alone in one (cgroup v2).
	const cgroupPeak = "/sys/fs/cgroup/memory.peak";
	if (existsSync(cgroupPeak)) {
		console.log(`Container memory: ${mib(Number(readFileSync(cgroupPeak, "utf8")))} at its peak`);
	}
}

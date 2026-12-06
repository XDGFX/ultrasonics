// Measures the output's library read and match index against a generated library on the fake
// server, which runs in a child process so its memory isn't counted (spec #256, "Size"). Run by
// hand, never in CI: `bun scripts/measure-library-read.ts [songs]`.
import { mkdtempSync, rmSync } from "node:fs";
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
} from "../test/fake-subsonic.ts";

const count = Number(process.argv.at(-1)) || 100_000;

/** A generated song with the fields a tagged Navidrome track carries, so a page is a realistic size. */
function taggedSong(n: number) {
	const song = generatedSong(n);
	const hex = n.toString(16).padStart(12, "0");
	return {
		...song,
		parent: `album-${n >> 4}`,
		album: `Album ${n >> 4}`,
		track: (n % 16) + 1,
		year: 1970 + (n % 55),
		coverArt: `mf-${song.id}_0`,
		size: 8_000_000 + n,
		contentType: "audio/flac",
		suffix: "flac",
		bitRate: 880,
		path: `${song.artist}/Album ${n >> 4}/${(n % 16) + 1} - ${song.title}.flac`,
		discNumber: 1,
		created: "2026-11-01T09:00:00Z",
		albumId: `album-${n >> 4}`,
		artistId: `artist-${n >> 8}`,
		type: "music",
		isVideo: false,
		mediaType: "song",
		musicBrainzId: `0f6b7a52-3c1d-4e8f-9a2b-${hex}`,
		isrc: [`QZTST${String(n).padStart(7, "0")}`],
		artists: [{ id: `artist-${n >> 8}`, name: song.artist }],
		displayArtist: song.artist,
	};
}

if (process.argv.includes("--serve")) {
	const server = startFakeSubsonic();
	for (let n = 0; n < count; n++) server.addSong(taggedSong(n));
	console.log(server.url);
} else {
	const child = Bun.spawn(["bun", import.meta.path, "--serve", String(count)], { stdout: "pipe" });
	const { value } = await child.stdout.getReader().read();
	const serverUrl = new TextDecoder().decode(value).trim();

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

	let peak = 0;
	const sample = () => {
		peak = Math.max(peak, process.memoryUsage.rss());
	};
	const sampler = setInterval(sample, 5);
	const baseline = process.memoryUsage.rss();
	const started = performance.now();
	const result = await plugin.run.outputs?.(context).finally(() => {
		clearInterval(sampler);
		child.kill();
		rmSync(configDir, { recursive: true, force: true });
	});
	const seconds = (performance.now() - started) / 1000;
	sample();

	const [written] = result?.playlists ?? [];
	const unmatched = written?.status === "written" ? written.unmatched.length : "n/a";
	const mib = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(0)} MiB`;
	console.log(`Library of ${count} songs; playlist of ${songs.length}, ${unmatched} unmatched`);
	console.log(`Whole output call: ${seconds.toFixed(1)} s`);
	console.log(`Resident memory: ${mib(baseline)} before, ${mib(peak)} at its peak`);
}

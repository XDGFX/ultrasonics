import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
	createRunContext,
	type LogEntry,
	type Plugin,
	RunPayload,
	type SongDictInput,
} from "@ultrasonics/plugin-sdk";
import itunesLibrary from "./index.ts";

const plugin: Plugin = itunesLibrary;

/** Runs the `inputs` handler through the SDK harness, settings parsed as the runner parses them. */
export async function readInputs(
	instance: Record<string, unknown>,
	persistent: Record<string, unknown> = {},
): Promise<{ songs: SongDictInput; logs: LogEntry[] }> {
	const logs: LogEntry[] = [];
	const payload = RunPayload.parse({
		component: "inputs",
		appletId: "applet",
		runId: "run",
		deadlineMs: Date.now() + 60_000,
		configDir: "/nonexistent",
		persistent: plugin.persistentSettings?.parse(persistent),
		instance: plugin.instanceSettings.inputs?.parse(instance),
	});
	const ctx = createRunContext(
		payload,
		{
			credentials: () => Promise.reject(new Error("itunes-library has no service auth")),
			log: (entry) => logs.push(entry),
		},
		{ declaresAuth: false },
	);
	const songs = await plugin.run.inputs?.(ctx);
	if (songs === undefined) throw new Error("itunes-library has no inputs handler");
	return { songs, logs };
}

export const lines = (logs: LogEntry[], level: LogEntry["level"]) =>
	logs.filter((entry) => entry.level === level).map((entry) => entry.message);

/** The music folder the Mac fixture names, as the library file gives it. */
export const macMusicFolder = "/Users/sam/Music/Music/Media.localized/Music";

/** The files under the Mac fixture's music folder that the tests make, by relative path. */
export const macFiles = {
	roadSong: "The Example Band/Long Drives/01 Road Song.mp3",
	// As the library writes it, decomposed, so it is found as written on any file system.
	nightBus: "Fête Club/Night Bus.m4a".normalize("NFD"),
	sunMoon: "Rock & Roll Society/Heavens/Sun + Moon.mp3",
	minorBlues: "Rock & Roll Society/Heavens/C# Minor Blues.mp3",
	untitled: "Unknown Artist/Unknown Album/untitled demo.mp3",
	saltPepper: "Duo/Salt & Pepper.mp3",
};

/** A small library file: `tracks` is the inside of its `Tracks` dict. */
export function plist(
	tracks: string,
	playlists: { name: string; items: number[] }[],
	doctype = '"http://www.apple.com/DTDs/PropertyList-1.0.dtd"',
): string {
	const playlistDicts = playlists.map(
		({ name, items }) =>
			`<dict><key>Name</key><string>${name}</string><key>Playlist Items</key><array>${items
				.map((id) => `<dict><key>Track ID</key><integer>${id}</integer></dict>`)
				.join("")}</array></dict>`,
	);
	return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple Computer//DTD PLIST 1.0//EN" ${doctype}>
<plist version="1.0">
<dict>
	<key>Library Persistent ID</key><string>0000000000000001</string>
	<key>Tracks</key><dict>${tracks}</dict>
	<key>Playlists</key><array>${playlistDicts.join("")}</array>
</dict>
</plist>
`;
}

/** A temporary folder for one test, removed by `cleanUp`. */
export class Scratch {
	readonly root = mkdtempSync(join(tmpdir(), "ultrasonics-itunes-library-"));
	readonly music = join(this.root, "music");

	/** Copies a fixture into the folder, returning its path. */
	fixture(name: string): string {
		const path = join(this.root, name);
		cpSync(join(import.meta.dir, "../test/fixtures", name), path);
		return path;
	}

	/** Writes `text` to a file in the folder, returning its path. */
	write(name: string, text: string): string {
		const path = join(this.root, name);
		writeFileSync(path, text);
		return path;
	}

	/** Makes a small byte file at `relative` under the music folder, returning its path. */
	song(relative: string): string {
		const path = join(this.music, relative);
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, "not really audio");
		return path;
	}

	cleanUp(): void {
		rmSync(this.root, { recursive: true, force: true });
	}
}

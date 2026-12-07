import { spyOn } from "bun:test";
import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	type StatsFs,
	statSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
	createRunContext,
	type LogEntry,
	type OutputResult,
	type Plugin,
	RunPayload,
	type SongDictInput,
	toFileUri,
} from "@ultrasonics/plugin-sdk";
import { RECORD_FILE } from "./folder-record.ts";
import folderExport from "./index.ts";

const plugin: Plugin = folderExport;

let root: string | undefined;

/** Spies restored after each test. */
export const spies: { mockRestore(): void }[] = [];

/**
 * Removes the test's folders and restores its spies. Each test file registers it: a hook here
 * would hold only for the first file to import this one.
 */
export function cleanUp(): void {
	if (root) rmSync(root, { recursive: true, force: true });
	root = undefined;
	for (const spy of spies.splice(0)) spy.mockRestore();
}

/** A temporary root holding an empty `music/` and `export/`, removed after the test. */
export function folders(): { music: string; exportDir: string } {
	root = mkdtempSync(join(tmpdir(), "ultrasonics-folder-export-"));
	const music = join(root, "music");
	const exportDir = join(root, "export");
	mkdirSync(music);
	mkdirSync(exportDir);
	return { music, exportDir };
}

/** Writes `bytes` to `path`, making its folder, and returns its `file://` location. */
export function source(path: string, bytes: string, mtimeMs = 1_700_000_000_000): string {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, bytes);
	utimesSync(path, mtimeMs / 1000, mtimeMs / 1000);
	const uri = toFileUri(path);
	if (uri === undefined) throw new Error(`${path} has no file URI`);
	return uri;
}

export const songs = (...playlists: SongDictInput["playlists"]): SongDictInput => ({
	version: 1,
	playlists,
});

/** Runs the `outputs` handler through the SDK harness, settings parsed as the runner parses them. */
export async function exportOutputs(
	input: SongDictInput,
	options: { dir: string; appletId?: string },
): Promise<{ result: OutputResult; logs: LogEntry[] }> {
	const logs: LogEntry[] = [];
	const payload = RunPayload.parse({
		component: "outputs",
		appletId: options.appletId ?? "applet",
		runId: "run",
		deadlineMs: Date.now() + 60_000,
		configDir: "/nonexistent",
		persistent: {},
		instance: plugin.instanceSettings.outputs?.parse({ dir: options.dir }),
		songs: input,
	});
	const context = createRunContext(
		payload,
		{
			credentials: () => Promise.reject(new Error("folder-export has no auth")),
			log: (entry) => logs.push(entry),
		},
		{ declaresAuth: false },
	);
	const result = await plugin.run.outputs?.(context);
	if (result === undefined) throw new Error("folder-export has no outputs handler");
	return { result, logs };
}

export const lines = (logs: LogEntry[], level: LogEntry["level"]) =>
	logs.filter((entry) => entry.level === level).map((entry) => entry.message);

export const record = (folder: string) =>
	JSON.parse(readFileSync(join(folder, RECORD_FILE), "utf8"));

/** Spies on `copyFile`, passing every call through unless `failing` says otherwise. */
export function spyOnCopy(failing?: (call: number, from: string) => Promise<void> | undefined) {
	const original = fs.copyFile;
	let calls = 0;
	const spy = spyOn(fs, "copyFile").mockImplementation(async (from, to, mode) => {
		calls++;
		await failing?.(calls, String(from));
		return original(from, to, mode);
	});
	spies.push(spy);
	return spy;
}

/** Makes `statfs` report `free` bytes free, or reject with `free` when it is an error. */
export function spyOnStatfs(free: number | Error) {
	const statfs = async (): Promise<StatsFs> => {
		if (free instanceof Error) throw free;
		// Only the two fields the space check reads.
		return { bavail: free / 4, bsize: 4 } as StatsFs;
	};
	// `statfs` is overloaded for `bigint`, which the output never asks for.
	const spy = spyOn(fs, "statfs").mockImplementation(statfs as unknown as typeof fs.statfs);
	spies.push(spy);
	return spy;
}

export const errno = (code: string) => Object.assign(new Error(code), { code });

/** The song files in `folder`, by name, with the inode each has. */
export const inodes = (folder: string): Record<string, number | undefined> =>
	Object.fromEntries(
		readdirSync(folder)
			.filter((name) => /^\d/.test(name))
			// readdir's order is the filesystem's: sorted on APFS, not on ext4.
			.sort()
			.map((name) => [name, statSync(join(folder, name)).ino]),
	);

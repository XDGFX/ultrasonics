import { afterEach } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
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
import folderExport from "./index.ts";

const plugin: Plugin = folderExport;

let root: string | undefined;
afterEach(() => {
	if (root) rmSync(root, { recursive: true, force: true });
	root = undefined;
});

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

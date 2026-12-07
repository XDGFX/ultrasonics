import { randomUUID } from "node:crypto";
// The default export, so a test can make `rename` fail and show an interrupted write is harmless.
import fs from "node:fs/promises";
import { join } from "node:path";
import type { Song } from "@ultrasonics/plugin-sdk";

/** Names Windows keeps for devices, whatever the extension (`CON.m3u8` is the console). */
const reservedName = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/**
 * A playlist name as a file stem that holds no separator, or `undefined` when nothing is left.
 * Leading dots go too, since a hidden file is one the input never reads.
 */
export function playlistStem(name: string): string | undefined {
	const stem = name
		.replace(/[\\/:*?"<>|\p{Cc}]/gu, "")
		.replace(/\s+/g, " ")
		.replace(/^[.\s]+/, "");
	// Trailing dots and spaces are cut by a scan: an end-anchored regex backtracks on each run of them.
	let end = stem.length;
	while (end > 0 && (stem[end - 1] === "." || stem[end - 1] === " ")) end--;
	return avoidDeviceName(stem.slice(0, end));
}

function avoidDeviceName(stem: string): string | undefined {
	if (stem === "") return undefined;
	const device = stem.split(".")[0]?.trimEnd() ?? "";
	return reservedName.test(device) ? `_${stem}` : stem;
}

/** A song's `#EXTINF` line: its duration in seconds, or -1, then `artists - title`. */
export function extinf(song: Song): string {
	const seconds = song.durationMs === undefined ? -1 : Math.round(song.durationMs / 1000);
	const label = song.artists.length > 0 ? `${song.artists.join(", ")} - ${song.title}` : song.title;
	return `#EXTINF:${seconds},${label.replace(/[\r\n]+/g, " ")}`;
}

/** A fresh hidden name in `dir` for a file being written, which no player reads. */
export const temporaryPath = (dir: string) => join(dir, `.ultrasonics-${randomUUID()}.tmp`);

/** Whether `name` is one `temporaryPath` gives, as a write cut short leaves behind. */
export const isTemporaryName = (name: string) => /^\.ultrasonics-.+\.tmp$/.test(name);

/** Writes `text` beside `target` under a hidden name, then renames it over `target`. */
export async function writeAtomically(dir: string, target: string, text: string): Promise<void> {
	const temporary = temporaryPath(dir);
	try {
		await fs.writeFile(temporary, text, { flag: "wx" });
		await fs.rename(temporary, target);
	} catch (error) {
		await fs.rm(temporary, { force: true });
		throw error;
	}
}

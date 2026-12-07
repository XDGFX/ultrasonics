// The default export, so a test can make one call fail.
import fs from "node:fs/promises";
import { join } from "node:path";
import type { Log } from "@ultrasonics/plugin-sdk";
import { byteSize } from "./byte-size.ts";
import { codeOf } from "./file-error.ts";
import { type FolderRecord, RECORD_FILE, readRecord } from "./folder-record.ts";

/** A playlist folder in the export folder that this applet's output made. */
export interface OwnFolder {
	name: string;
	record: FolderRecord;
}

/** The folders in `dir` whose record is this applet's. A link to a folder is never one. */
export async function ownFolders(dir: string, appletId: string): Promise<OwnFolder[]> {
	const own: OwnFolder[] = [];
	for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
		if (!entry.isDirectory()) continue;
		const record = await readRecord(join(dir, entry.name));
		if (record?.appletId === appletId) own.push({ name: entry.name, record });
	}
	return own;
}

/** Logs what the export folder holds from this applet, as the run's last line. */
export async function logHoldings(dir: string, appletId: string, log: Log): Promise<void> {
	let own: OwnFolder[];
	try {
		own = await ownFolders(dir, appletId);
	} catch (error) {
		// A line that only reports never costs the run its playlists' results.
		log.debug(`Couldn't list the export folder to sum what it holds (${codeOf(error)}).`);
		return;
	}
	const files = own.flatMap(({ record }) =>
		Object.values(record.files).filter((file) => file !== null),
	);
	const bytes = files.reduce((sum, { size }) => sum + size, 0);
	const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
	log.info(
		`The export folder holds ${count(own.length, "playlist")} from this applet: ${count(files.length, "song")}, ${byteSize(bytes)}.`,
	);
}

/** Removes `path` if it is there, giving the bytes that frees. */
async function removeFile(path: string): Promise<number> {
	try {
		const { size } = await fs.lstat(path);
		await fs.rm(path);
		return size;
	} catch (error) {
		if (codeOf(error) === "ENOENT") return 0;
		throw error;
	}
}

/**
 * Removes what the output put in a folder no playlist uses any more, then the folder unless
 * anything else is left in it (spec #344, "Keeping the export in step across runs"). Gives the
 * bytes freed.
 */
export async function removeFolder(dir: string, folder: OwnFolder, log: Log): Promise<number> {
	const path = join(dir, folder.name);
	let freed = 0;
	for (const name of [
		...Object.keys(folder.record.files),
		folder.record.playlistFile,
		RECORD_FILE,
	]) {
		freed += await removeFile(join(path, name));
	}
	try {
		await fs.rmdir(path);
	} catch (error) {
		if (codeOf(error) !== "ENOTEMPTY" && codeOf(error) !== "EEXIST") throw error;
		log.warn(
			`Left the folder "${folder.name}" in the export folder, since it holds files this output didn't put there.`,
		);
	}
	return freed;
}

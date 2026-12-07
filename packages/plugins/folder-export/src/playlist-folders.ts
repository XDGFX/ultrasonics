import { constants } from "node:fs";
// The default export, so a test can make one call fail, as `copyFile` running out of space.
import fs from "node:fs/promises";
import { basename, isAbsolute, join, relative, sep } from "node:path";
import {
	extinf,
	isTemporaryName,
	temporaryPath,
	writeAtomically,
} from "@ultrasonics/plugin-local-playlists/m3u";
import {
	fromFileUri,
	type Log,
	type OutputResult,
	type Playlist,
	type PlaylistResult,
	type Song,
	type SongDict,
} from "@ultrasonics/plugin-sdk";
import { type Copied, type FolderRecord, readRecord, writeRecord } from "./folder-record.ts";
import { folderName, nameKey, numberWidth, songFileName } from "./names.ts";
import type { OutputSettings } from "./output-settings.ts";

/** What one output call needs from its run context. */
export interface ExportRun {
	songs: SongDict;
	instance: OutputSettings;
	log: Log;
	appletId: string;
}

/** What every playlist in one output call shares. */
interface Writing {
	dir: string;
	/** The export folder with its links resolved, to tell a source inside it. */
	realDir: string;
	log: Log;
	appletId: string;
	/** Folder names taken in this run, by `nameKey`. */
	claimed: Set<string>;
	/** Set once a copy runs out of space, so later playlists that need one don't try. */
	diskFull: boolean;
}

/** A song whose file can be copied, and the name its copy has. */
interface SongFile extends Copied {
	index: number;
	song: Song;
	target: string;
}

/** A failed write, naming the file it failed on. */
class FileError extends Error {
	constructor(
		readonly file: string,
		readonly code: string,
	) {
		super(`${file} (${code})`);
	}
}

function codeOf(error: unknown): string {
	const code = (error as NodeJS.ErrnoException).code;
	return code ?? (error instanceof Error ? error.message : String(error));
}

/** Runs `op`, turning its failure into a `FileError` on `file`. */
async function writingTo<T>(file: string, op: () => Promise<T>): Promise<T> {
	try {
		return await op();
	} catch (error) {
		throw new FileError(file, codeOf(error));
	}
}

const exists = (path: string) =>
	fs.lstat(path).then(
		() => true,
		() => false,
	);

/** Whether two paths name one file, as two spellings do where case doesn't count. */
async function sameFile(a: string, b: string): Promise<boolean> {
	try {
		const [first, second] = await Promise.all([fs.stat(a), fs.stat(b)]);
		return first.dev === second.dev && first.ino === second.ino;
	} catch {
		return false;
	}
}

const within = (parent: string, child: string) => {
	const path = relative(parent, child);
	return path === "" || !(path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path));
};

/** `one` for a single song, else `many`, each with `{k}` for the count. */
const bySongs = (count: number, one: string, many: string) =>
	(count === 1 ? one : many).replace("{k}", String(count));

/** Throws unless the export folder can be listed, before any file is touched (ADR-0020 §3). */
async function assertFolder(dir: string): Promise<void> {
	try {
		await fs.readdir(dir);
	} catch (error) {
		const code = codeOf(error);
		if (code === "ENOENT") throw new Error(`The export folder ${dir} doesn't exist.`);
		if (code === "ENOTDIR") throw new Error(`The export folder ${dir} isn't a folder.`);
		throw new Error(`Couldn't open the export folder ${dir} (${code}).`);
	}
}

const skipped = (playlist: number, code: string, message: string): PlaylistResult => ({
	status: "skipped",
	playlist,
	code,
	message,
});

const failed = (playlist: number, code: string, message: string): PlaylistResult => ({
	status: "failed",
	playlist,
	code,
	message,
});

/** Copies each playlist it receives into a folder of its own (spec #344, "Writing a playlist"). */
export async function exportPlaylists(run: ExportRun): Promise<OutputResult> {
	const { dir } = run.instance;
	await assertFolder(dir);
	const writing: Writing = {
		dir,
		realDir: await fs.realpath(dir),
		log: run.log,
		appletId: run.appletId,
		claimed: new Set(),
		diskFull: false,
	};

	const playlists: PlaylistResult[] = [];
	for (const [position, playlist] of run.songs.playlists.entries()) {
		try {
			playlists.push(await writePlaylist(playlist, position, writing));
		} catch (error) {
			const where =
				error instanceof FileError ? ` to ${error.file} (${error.code})` : ` (${codeOf(error)})`;
			playlists.push(
				failed(position, "write-error", `Couldn't write playlist "${playlist.name}"${where}.`),
			);
		}
	}
	return { playlists };
}

/** Each song's file, or why it has none it can be copied from (spec #344, "Where the files come from"). */
async function findSources(playlist: Playlist, writing: Writing) {
	const found: Omit<SongFile, "target">[] = [];
	const noLocation: number[] = [];
	const unreadable: { index: number; path: string }[] = [];
	const inside: number[] = [];
	for (const [index, song] of playlist.songs.entries()) {
		const path = song.location === undefined ? undefined : fromFileUri(song.location);
		if (path === undefined) {
			noLocation.push(index);
			continue;
		}
		try {
			const stat = await fs.stat(path);
			if (!stat.isFile()) throw new Error("not a file");
			await fs.access(path, constants.R_OK);
			if (within(writing.realDir, await fs.realpath(path))) inside.push(index);
			else found.push({ index, song, source: path, size: stat.size, mtimeMs: stat.mtimeMs });
		} catch {
			unreadable.push({ index, path });
		}
	}

	const { log } = writing;
	const name = `"${playlist.name}"`;
	if (noLocation.length > 0) {
		log.warn(
			bySongs(
				noLocation.length,
				`${name}: 1 song has no music file, so it wasn't exported. Put the local music database before this output to find it.`,
				`${name}: {k} songs have no music file, so they weren't exported. Put the local music database before this output to find them.`,
			),
		);
	}
	if (unreadable.length > 0) {
		log.warn(
			bySongs(
				unreadable.length,
				`${name}: 1 song's music file is missing or can't be read, so it wasn't exported.`,
				`${name}: {k} songs' music files are missing or can't be read, so they weren't exported.`,
			),
		);
		log.debug(`${name}: missing or unreadable: ${unreadable.map(({ path }) => path).join(", ")}`);
	}
	if (inside.length > 0) {
		log.warn(
			bySongs(
				inside.length,
				`${name}: 1 song's music file is inside the export folder, so it wasn't exported.`,
				`${name}: {k} songs' music files are inside the export folder, so they weren't exported.`,
			),
		);
	}
	return { found, unmatched: [...noLocation, ...unreadable.map(({ index }) => index), ...inside] };
}

/** The folder's record when it is this applet's, `"taken"` when anything else is there. */
async function ownerOf(
	folder: string,
	appletId: string,
): Promise<FolderRecord | "taken" | undefined> {
	let isFolder: boolean;
	try {
		isFolder = (await fs.lstat(folder)).isDirectory();
	} catch (error) {
		if (codeOf(error) === "ENOENT") return undefined;
		throw new FileError(folder, codeOf(error));
	}
	const record = isFolder ? await readRecord(folder) : undefined;
	return record?.appletId === appletId ? record : "taken";
}

/** How each wanted file gets into place: kept where it is, moved from another name, or copied. */
async function plan(folder: string, wanted: SongFile[], old: FolderRecord["files"]) {
	const sizes = new Map<string, number>();
	for (const name of Object.keys(old)) {
		const stat = await fs.stat(join(folder, name)).catch(() => undefined);
		if (stat?.isFile()) sizes.set(name, stat.size);
	}
	const unused = new Set(sizes.keys());
	const matches = (name: string, file: SongFile) => {
		const entry = old[name];
		return (
			entry?.source === file.source &&
			entry.size === file.size &&
			entry.mtimeMs === file.mtimeMs &&
			sizes.get(name) === file.size
		);
	};

	const moves: { from: string; file: SongFile }[] = [];
	const copies: SongFile[] = [];
	const rest: SongFile[] = [];
	for (const file of wanted) {
		// A file a cut-short run renamed into place is whole, so the source's size is enough.
		const inPlace =
			matches(file.target, file) ||
			(old[file.target] === null && sizes.get(file.target) === file.size);
		if (inPlace && unused.delete(file.target)) continue;
		rest.push(file);
	}
	for (const file of rest) {
		const from = [...unused].find((name) => matches(name, file));
		if (from === undefined) copies.push(file);
		else {
			unused.delete(from);
			moves.push({ from, file });
		}
	}
	return { moves, copies };
}

const copiedOf = ({ source, size, mtimeMs }: SongFile): Copied => ({ source, size, mtimeMs });

const outOfSpace = (playlist: number, name: string, left: number) =>
	failed(
		playlist,
		"disk-full",
		`Ran out of space in the export folder while copying "${name}". ${left} of its songs weren't copied.`,
	);

/** Whether `path` names a file this process can still read. */
async function readable(path: string): Promise<boolean> {
	try {
		await fs.access(path, constants.R_OK);
		return (await fs.stat(path)).isFile();
	} catch {
		return false;
	}
}

/**
 * Whether writing `name` replaces nothing or only a file the record lists, under that spelling or
 * another that is the same file where case doesn't count.
 */
async function isOurs(folder: string, name: string, old: FolderRecord["files"]): Promise<boolean> {
	const path = join(folder, name);
	if (name in old || !(await exists(path))) return true;
	for (const recorded of Object.keys(old)) {
		if (nameKey(recorded) === nameKey(name) && (await sameFile(join(folder, recorded), path))) {
			return true;
		}
	}
	return false;
}

/** Removes what a run cut short left under a temporary name. */
async function removeTemporaries(folder: string): Promise<void> {
	for (const name of await writingTo(folder, () => fs.readdir(folder))) {
		if (isTemporaryName(name))
			await writingTo(join(folder, name), () => fs.rm(join(folder, name), { force: true }));
	}
}

/**
 * Removes `path` and says whether it was there, unless it is one of `kept` under another spelling,
 * as where case doesn't count.
 */
async function removeUnlessKept(path: string, kept: string[]): Promise<boolean> {
	for (const keep of kept) {
		if (nameKey(basename(keep)) === nameKey(basename(path)) && (await sameFile(path, keep))) {
			return false;
		}
	}
	try {
		await fs.rm(path);
		return true;
	} catch (error) {
		if (codeOf(error) === "ENOENT") return false;
		throw new FileError(path, codeOf(error));
	}
}

async function writePlaylist(
	playlist: Playlist,
	position: number,
	writing: Writing,
): Promise<PlaylistResult> {
	const { name } = playlist;
	if (playlist.songs.length === 0)
		return skipped(position, "empty", `Playlist "${name}" has no songs.`);

	const { found, unmatched } = await findSources(playlist, writing);
	if (found.length === 0) {
		return skipped(position, "no-locations", `Playlist "${name}" has no song with a music file.`);
	}

	const folderAs = folderName(name);
	if (folderAs === undefined) {
		return skipped(
			position,
			"invalid-name",
			`Playlist "${name}" has no characters a folder name can hold.`,
		);
	}
	const key = nameKey(folderAs);
	if (writing.claimed.has(key)) {
		return skipped(
			position,
			"duplicate-name",
			`Playlist "${name}" would share the folder "${folderAs}" with another playlist in this run.`,
		);
	}
	writing.claimed.add(key);

	const folder = join(writing.dir, folderAs);
	const owner = await ownerOf(folder, writing.appletId);
	if (owner === "taken") {
		return skipped(
			position,
			"folder-taken",
			`A folder named "${folderAs}" is already in the export folder, and this output didn't make it, so "${name}" wasn't exported.`,
		);
	}

	const width = numberWidth(playlist.songs.length);
	const wanted = found.map((file) => ({
		...file,
		target: songFileName(file.index + 1, width, file.song, file.source),
	}));
	const old = owner?.files ?? {};
	const { moves, copies } = await plan(folder, wanted, old);
	if (writing.diskFull && copies.length > 0) return outOfSpace(position, name, copies.length);

	const changing = [...moves.map(({ file }) => file.target), ...copies.map(({ target }) => target)];
	for (const target of changing) {
		// A file of this name the record doesn't list is the user's, and is never replaced.
		if (!(await isOurs(folder, target, old))) {
			throw new FileError(join(folder, target), "EEXIST");
		}
	}

	if (owner === undefined) await writingTo(folder, () => fs.mkdir(folder));
	else await removeTemporaries(folder);
	const writer = new PlaylistFolder(folder, `${folderAs}.m3u`, owner, {
		appletId: writing.appletId,
		playlist: { name, id: playlist.id },
	});
	await writer.claim(changing);
	await writer.move(moves);
	const copying = await writer.copy(copies);
	if ("left" in copying) {
		writing.diskFull = true;
		await writer.recordWhatIsThere();
		return outOfSpace(position, name, copying.left);
	}
	const { copied, unreadable } = copying;
	if (unreadable.length > 0) {
		writing.log.warn(
			bySongs(
				unreadable.length,
				`"${name}": 1 song's music file couldn't be read while copying, so it wasn't exported.`,
				`"${name}": {k} songs' music files couldn't be read while copying, so they weren't exported.`,
			),
		);
		writing.log.debug(
			`"${name}": couldn't read while copying: ${unreadable.map(({ file, code }) => `${file.source} (${code})`).join(", ")}`,
		);
	}

	const failedReads = new Set(unreadable.map(({ file }) => file));
	const exported = wanted.filter((file) => !failedReads.has(file));
	const removed = await writer.finish(exported);
	writing.log.info(
		`"${name}": ${bySongs(exported.length, "1 song", "{k} songs")}, ${copied} copied, ${removed} removed`,
	);
	const unread = unreadable.map(({ file }) => file.index);
	return {
		status: "written",
		playlist: position,
		unmatched: [...unmatched, ...unread].sort((a, b) => a - b),
	};
}

/** One playlist's folder while it is written, tracking what each recorded name holds on disk. */
class PlaylistFolder {
	/** By file name, what the output put there that is there now. */
	private readonly contents: Map<string, Copied | null>;

	constructor(
		private readonly folder: string,
		private readonly playlistFile: string,
		private readonly owner: FolderRecord | undefined,
		private readonly identity: Pick<FolderRecord, "appletId" | "playlist">,
	) {
		this.contents = new Map(Object.entries(owner?.files ?? {}));
	}

	private async record(files: FolderRecord["files"], playlistFile = this.playlistFile) {
		const record: FolderRecord = { version: 1, ...this.identity, playlistFile, files };
		await writingTo(this.folder, () => writeRecord(this.folder, record));
	}

	/** Records what each name holds now and each new one as `null`, before anything changes. */
	async claim(changing: string[]): Promise<void> {
		await this.record({
			...Object.fromEntries(changing.map((target) => [target, null])),
			...Object.fromEntries(this.contents),
		});
	}

	/** Renames reused files through temporary names, so no rename replaces one still to move. */
	async move(moves: { from: string; file: SongFile }[]): Promise<void> {
		const parked: { temporary: string; file: SongFile }[] = [];
		for (const { from, file } of moves) {
			const temporary = temporaryPath(this.folder);
			const path = join(this.folder, from);
			await writingTo(path, () => fs.rename(path, temporary));
			this.contents.delete(from);
			parked.push({ temporary, file });
		}
		for (const { temporary, file } of parked) {
			const target = join(this.folder, file.target);
			await writingTo(target, () => fs.rename(temporary, target));
			this.contents.set(file.target, copiedOf(file));
		}
	}

	/**
	 * Copies each file to a temporary name and renames it into place. Stops at the first copy that
	 * runs out of space, giving how many were left; a source that can't be read is passed over.
	 */
	async copy(
		copies: SongFile[],
	): Promise<
		{ copied: number; unreadable: { file: SongFile; code: string }[] } | { left: number }
	> {
		const unreadable: { file: SongFile; code: string }[] = [];
		let copied = 0;
		for (const [attempted, file] of copies.entries()) {
			const target = join(this.folder, file.target);
			const temporary = temporaryPath(this.folder);
			try {
				await fs.copyFile(file.source, temporary, constants.COPYFILE_EXCL);
			} catch (error) {
				await fs.rm(temporary, { force: true });
				const code = codeOf(error);
				if (code === "ENOSPC" || code === "EDQUOT") return { left: copies.length - attempted };
				if (code === "EIO" || !(await readable(file.source))) {
					unreadable.push({ file, code });
					continue;
				}
				throw new FileError(target, code);
			}
			await writingTo(target, async () => {
				try {
					await fs.rename(temporary, target);
				} catch (error) {
					await fs.rm(temporary, { force: true });
					throw error;
				}
			});
			this.contents.set(file.target, copiedOf(file));
			copied++;
		}
		return { copied, unreadable };
	}

	/** Records the files in the folder now, leaving the playlist file as it was. */
	async recordWhatIsThere(): Promise<void> {
		const files: FolderRecord["files"] = {};
		for (const [name, entry] of this.contents) {
			if (await exists(join(this.folder, name))) files[name] = entry;
		}
		await this.record(files, this.owner?.playlistFile ?? this.playlistFile);
	}

	/**
	 * Writes the `.m3u` of `exported`, removes the recorded files no longer wanted, then records
	 * exactly what the folder holds. Gives how many files were removed.
	 */
	async finish(exported: SongFile[]): Promise<number> {
		const m3u = join(this.folder, this.playlistFile);
		const text = ["#EXTM3U", ...exported.flatMap((file) => [extinf(file.song), file.target])]
			.map((line) => `${line}\r\n`)
			.join("");
		await writingTo(m3u, () => writeAtomically(this.folder, m3u, text));

		const targets = new Set(exported.map(({ target }) => target));
		const kept = [...targets].map((target) => join(this.folder, target));
		let removed = 0;
		for (const stale of new Set([
			...Object.keys(this.owner?.files ?? {}),
			...this.contents.keys(),
		])) {
			if (targets.has(stale)) continue;
			if (await removeUnlessKept(join(this.folder, stale), kept)) removed++;
		}
		const previous = this.owner?.playlistFile;
		if (previous !== undefined && previous !== this.playlistFile) {
			await removeUnlessKept(join(this.folder, previous), [m3u]);
		}
		await this.record(Object.fromEntries(exported.map((file) => [file.target, copiedOf(file)])));
		return removed;
	}
}

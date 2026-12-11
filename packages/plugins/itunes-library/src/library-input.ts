import { posix, win32 } from "node:path";
import {
	isFile,
	type PathMapping,
	toLocalPath,
} from "@ultrasonics/plugin-local-playlists/path-mapping";
import {
	fromFileUri,
	type Log,
	nameFilter,
	normaliseDate,
	type PlaylistInput,
	type SongDictInput,
	type SongInput,
	toFileUri,
} from "@ultrasonics/plugin-sdk";
import type { InputSettings } from "./input-settings.ts";
import { type Fields, type Library, type PlaylistRecord, readLibraryFile } from "./library-file.ts";

const text = (fields: Fields, key: string) => {
	const value = fields[key];
	return typeof value === "string" ? value.trim() || undefined : undefined;
};
const integer = (fields: Fields, key: string) => {
	const value = fields[key];
	return typeof value === "number" && Number.isSafeInteger(value) ? value : undefined;
};

/**
 * The master library, a built-in list, a folder or a hidden playlist: never the user's own
 * (spec #352, "Which playlists"). Built-in lists sit below 200; iTunes' default smart playlists,
 * which the user sees and may have edited, from 200 up.
 */
function isBuiltIn(fields: Fields): boolean {
	const kind = integer(fields, "Distinguished Kind");
	return (
		fields.Master === true ||
		fields.Folder === true ||
		fields.Visible === false ||
		(kind !== undefined && kind < 200)
	);
}

/** The path a `file:` location names, with a network share's `//server/…` made a UNC path. */
function pathOf(location: string): string | undefined {
	const path = fromFileUri(location);
	return path && /^\/\/[^/]/.test(path) ? path.replaceAll("/", "\\") : path;
}

function stemOf(path: string): string | undefined {
	const { basename, extname } = path.startsWith("/") ? posix : win32;
	const name = basename(path);
	return basename(name, extname(name)).trim() || name.trim() || undefined;
}

type Entry =
	| { kind: "song"; song: SongInput; path?: string | undefined }
	| { kind: "web" | "untitled" };

/** Each distinct path's file, checked once a run as written, then in NFC, then in NFD. */
class Locator {
	#checked = new Map<string, Promise<string | undefined>>();

	find(path: string): Promise<string | undefined> {
		let found = this.#checked.get(path);
		if (!found) {
			found = firstFile([...new Set([path, path.normalize("NFC"), path.normalize("NFD")])]);
			this.#checked.set(path, found);
		}
		return found;
	}
}

async function firstFile(paths: string[]): Promise<string | undefined> {
	for (const path of paths) if (await isFile(path)) return toFileUri(path);
	return undefined;
}

/** A track as a song, without its location, or why it is skipped. */
function entryOf(track: Fields, space: string | undefined, mapping: PathMapping): Entry {
	const location = text(track, "Location");
	if (track["Track Type"] === "URL" || (location && /^https?:/i.test(location))) {
		return { kind: "web" };
	}
	const named = location ? pathOf(location) : undefined;
	const title = text(track, "Name") ?? (named ? stemOf(named) : undefined);
	if (title === undefined) return { kind: "untitled" };
	const artist = text(track, "Artist");
	const year = integer(track, "Year");
	const duration = integer(track, "Total Time");
	const persistentId = text(track, "Persistent ID");
	const song: SongInput = {
		title,
		artists: artist ? [artist] : [],
		album: text(track, "Album"),
		date: year !== undefined && year >= 1 && year <= 9999 ? normaliseDate(year) : undefined,
		durationMs: duration !== undefined && duration > 0 ? duration : undefined,
		id: space && persistentId ? { [space]: persistentId } : {},
	};
	for (const key of Object.keys(song) as (keyof SongInput)[]) {
		if (song[key] === undefined) delete song[key];
	}
	const remote = track["Track Type"] === "Remote";
	return {
		kind: "song",
		song,
		path: named && !remote ? toLocalPath(named, mapping) : undefined,
	};
}

interface Skips {
	web: number;
	missing: number;
	untitled: number;
}

function skipsLine(name: string, skips: Skips): string | undefined {
	const parts = [];
	if (skips.web > 0) parts.push(`${skips.web} web addresses`);
	if (skips.missing > 0) parts.push(`${skips.missing} songs not in the library`);
	if (skips.untitled > 0) parts.push(`${skips.untitled} songs without a title`);
	if (parts.length === 0) return undefined;
	const listed =
		parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
	return `In "${name}", skipped ${listed}.`;
}

/** Reads the library file's playlists (spec #352). */
export async function readLibrary(
	settings: InputSettings,
	mapping: PathMapping,
	log: Log,
): Promise<SongDictInput> {
	const filter = settings.filter?.trim();
	const matches = filter ? nameFilter(filter) : undefined;
	// Called as a playlist's keys arrive, so it refuses only once a key decides.
	const library = await readLibraryFile(settings.file, (fields) => {
		const name = text(fields, "Name");
		if (isBuiltIn(fields)) return false;
		return !matches || name === undefined || matches(name);
	});
	if (filter && library.playlists.length === 0) {
		log.warn(`The filter "${filter}" matched no playlist in ${settings.file}.`);
	}

	const libraryId = text(library.fields, "Library Persistent ID");
	const space = libraryId ? `itunes:${libraryId}` : undefined;
	const reader = new PlaylistReader(library, space, mapping, log);
	const playlists: PlaylistInput[] = [];
	for (const record of library.playlists) {
		const playlist = await reader.read(record);
		if (playlist) playlists.push(playlist);
	}
	warnSameNames(playlists, log);
	return { version: 1, playlists };
}

class PlaylistReader {
	readonly #locator = new Locator();
	readonly #entries = new Map<string, Entry>();
	readonly #musicFolder: string | undefined;

	constructor(
		private readonly library: Library,
		private readonly space: string | undefined,
		private readonly mapping: PathMapping,
		private readonly log: Log,
	) {
		const folder = text(library.fields, "Music Folder");
		this.#musicFolder = folder ? pathOf(folder) : undefined;
	}

	#entry(trackId: number): Entry | undefined {
		const key = String(trackId);
		let entry = this.#entries.get(key);
		if (entry === undefined) {
			const track = this.library.tracks.get(key);
			if (track === undefined) return undefined;
			entry = entryOf(track, this.space, this.mapping);
			this.#entries.set(key, entry);
		}
		return entry;
	}

	async read(record: PlaylistRecord): Promise<PlaylistInput | undefined> {
		const name = text(record.fields, "Name");
		// A playlist always has a name in Music; one without could be written by nothing.
		if (name === undefined) return undefined;
		const skips: Skips = { web: 0, missing: 0, untitled: 0 };
		const songs: SongInput[] = [];
		const lookedFor = new Set<string>();
		let unlocated = 0;
		for (const trackId of record.items) {
			const entry = this.#entry(trackId);
			if (entry === undefined) {
				skips.missing++;
				continue;
			}
			if (entry.kind !== "song") {
				skips[entry.kind]++;
				continue;
			}
			const location = entry.path ? await this.#locator.find(entry.path) : undefined;
			if (location === undefined) {
				unlocated++;
				if (entry.path) lookedFor.add(entry.path);
			}
			songs.push({ ...entry.song, id: { ...entry.song.id }, ...(location ? { location } : {}) });
		}
		const skipped = skipsLine(name, skips);
		if (skipped) this.log.warn(skipped);
		if (songs.length === 0) {
			this.log.warn(`Skipped "${name}": it has no songs.`);
			return undefined;
		}
		this.log.info(`Read "${name}": ${songs.length} songs`);
		if (unlocated > 0) this.#warnUnlocated(name, unlocated, songs.length, [...lookedFor]);

		const description = text(record.fields, "Description");
		const playlistId = text(record.fields, "Playlist Persistent ID");
		return {
			name,
			...(description ? { description } : {}),
			id: this.space && playlistId ? { [this.space]: playlistId } : {},
			songs,
		};
	}

	#warnUnlocated(name: string, unlocated: number, total: number, lookedFor: string[]): void {
		let line = `"${name}": ${unlocated} of ${total} songs have no music file ultrasonics can see, so they carry no location. Put the local music database after this input to find them by their tags.`;
		if (unlocated === total) {
			line +=
				" If your music is somewhere else on the computer running ultrasonics, or in Docker inside the container, check the music folders in this plugin's settings.";
			if (this.#musicFolder) line += ` The library says its music was in ${this.#musicFolder}.`;
		}
		this.log.warn(line);
		if (lookedFor.length > 0) {
			this.log.debug(`"${name}": looked for ${lookedFor.slice(0, 5).join(", ")}`);
		}
	}
}

/** One warning per name that several playlists share, compared as the name filter compares. */
function warnSameNames(playlists: PlaylistInput[], log: Log): void {
	const byName = new Map<string, { name: string; count: number }>();
	for (const { name } of playlists) {
		const key = name.normalize("NFC").toLowerCase();
		const seen = byName.get(key);
		if (seen) seen.count++;
		else byName.set(key, { name, count: 1 });
	}
	for (const { name, count } of byName.values()) {
		if (count > 1) {
			log.warn(
				`${count} playlists are named "${name}". All were read, so an output may write only one of them.`,
			);
		}
	}
}

import { Database, SQLiteError } from "bun:sqlite";
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { coreTitle } from "@ultrasonics/matcher";
import { type Log, Song, type SongInput, toFileUri } from "@ultrasonics/plugin-sdk";

/** The index's file in the plugin's `configDir` (spec #179, "The index"). */
export const INDEX_FILE = "library.db";

/** Appended to a damaged index's name when it is set aside to be rebuilt. */
export const DAMAGED_SUFFIX = ".damaged";

/** Bumped whenever the tables change: the index is a cache, rebuilt rather than migrated. */
const SCHEMA_VERSION = "2";

/**
 * The cap on the files one ISRC or MusicBrainz id finds. A title has none: the files that share
 * one are different recordings, and only the matcher can choose among them.
 */
const ID_CANDIDATE_LIMIT = 25;

/** How long a run waits for another run's write before failing (ADR-0011 §5). */
const BUSY_TIMEOUT_MS = 30_000;

const SCHEMA = `
	CREATE TABLE files (
		path TEXT PRIMARY KEY,
		size INTEGER NOT NULL,
		mtime_ms REAL NOT NULL,
		title TEXT NOT NULL,
		title_key TEXT NOT NULL,
		core_title TEXT NOT NULL,
		artists TEXT NOT NULL,
		album TEXT,
		date TEXT,
		isrc TEXT,
		duration_ms INTEGER,
		musicbrainz TEXT
	);
	CREATE INDEX files_isrc ON files (isrc);
	CREATE INDEX files_musicbrainz ON files (musicbrainz);
	CREATE INDEX files_title_key ON files (title_key);
	CREATE INDEX files_core_title ON files (core_title);
`;

/** A file as the last scan saw it on disk. */
export interface FileStamp {
	size: number;
	mtimeMs: number;
}

export interface IndexedFile extends FileStamp {
	path: string;
	song: SongInput;
}

interface FileRow {
	path: string;
	title: string;
	artists: string;
	album: string | null;
	date: string | null;
	isrc: string | null;
	duration_ms: number | null;
	musicbrainz: string | null;
}

/**
 * Lowercase, without accents, with punctuation collapsed to spaces. It only selects candidates:
 * the matcher judges them.
 */
export function titleKey(title: string): string {
	return title
		.normalize("NFKD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();
}

/** The title cut before its first bracket, dash or colon, as the Plex output's fallback search. */
export function cutTitle(title: string): string {
	return title.split(/[([{\-‐–—:]/)[0]?.trim() ?? "";
}

/** Whether `error` says the file isn't a usable SQLite database. */
function isDamaged(error: unknown): boolean {
	return (
		error instanceof SQLiteError &&
		(error.code === "SQLITE_NOTADB" || error.code === "SQLITE_CORRUPT")
	);
}

/**
 * The plugin's own index of the music folder: a cache that can be deleted at any time, so a
 * mismatch or a damaged file is rebuilt, never migrated (spec #179, decision 1). The handle never
 * leaves the handler that opened it.
 */
export class LibraryIndex {
	private constructor(private readonly db: Database) {}

	/** Opens `<configDir>/library.db` for `musicDir`, rebuilding it with a `warn` when it can't serve. */
	static open(configDir: string, musicDir: string, log: Log): LibraryIndex {
		mkdirSync(configDir, { recursive: true });
		const path = join(configDir, INDEX_FILE);
		try {
			return LibraryIndex.prepare(path, musicDir, log);
		} catch (error) {
			if (!isDamaged(error)) throw error;
			const kept = `${path}${DAMAGED_SUFFIX}`;
			log.warn(
				`The music index ${path} was damaged, so it was kept as ${kept} and is being rebuilt.`,
			);
			for (const suffix of ["", "-wal", "-shm"]) {
				// An older damaged copy's journal must not end up paired with this one's file.
				if (existsSync(`${path}${suffix}`)) renameSync(`${path}${suffix}`, `${kept}${suffix}`);
				else rmSync(`${kept}${suffix}`, { force: true });
			}
			return LibraryIndex.prepare(path, musicDir, log);
		}
	}

	private static prepare(path: string, musicDir: string, log: Log): LibraryIndex {
		const db = new Database(path, { create: true, strict: true });
		try {
			db.run(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
			db.run("PRAGMA journal_mode = WAL");
			db.transaction(() => {
				db.run("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
				const meta = new Map(
					db
						.query<{ key: string; value: string }, []>("SELECT key, value FROM meta")
						.all()
						.map((row) => [row.key, row.value]),
				);
				const version = meta.get("version");
				const builtFor = meta.get("musicDir");
				if (version === SCHEMA_VERSION && builtFor === musicDir) return;
				if (version !== undefined) {
					const reason =
						version === SCHEMA_VERSION
							? `was built for ${builtFor}, not ${musicDir}`
							: "was built by another version of this plugin";
					log.warn(`The music index ${path} ${reason}, so it is being rebuilt.`);
				}
				db.run("DROP TABLE IF EXISTS files");
				db.run(SCHEMA);
				db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('version', ?), ('musicDir', ?)", [
					SCHEMA_VERSION,
					musicDir,
				]);
			}).immediate();
			return new LibraryIndex(db);
		} catch (error) {
			db.close(true);
			throw error;
		}
	}

	/** Every indexed file's stamp, by path. */
	stamps(): Map<string, FileStamp> {
		const rows = this.db
			.query<{ path: string; size: number; mtime_ms: number }, []>(
				"SELECT path, size, mtime_ms FROM files",
			)
			.all();
		return new Map(rows.map((row) => [row.path, { size: row.size, mtimeMs: row.mtime_ms }]));
	}

	/** Adds or replaces files, in one transaction. */
	write(files: readonly IndexedFile[]): void {
		const upsert = this.db.prepare(
			`INSERT OR REPLACE INTO files
				(path, size, mtime_ms, title, title_key, core_title, artists, album, date, isrc, duration_ms, musicbrainz)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		);
		this.db
			.transaction(() => {
				for (const { path, size, mtimeMs, song } of files) {
					upsert.run(
						path,
						size,
						mtimeMs,
						song.title,
						titleKey(song.title),
						coreTitle(song.title),
						JSON.stringify(song.artists),
						song.album ?? null,
						song.date ?? null,
						song.isrc ?? null,
						song.durationMs ?? null,
						song.id?.musicbrainz ?? null,
					);
				}
			})
			.immediate();
	}

	/** Drops files the scan no longer found, in one transaction. */
	remove(paths: readonly string[]): void {
		const drop = this.db.prepare("DELETE FROM files WHERE path = ?");
		this.db
			.transaction(() => {
				for (const path of paths) drop.run(path);
			})
			.immediate();
	}

	/**
	 * The indexed files that could be `song`: by ISRC, MusicBrainz id and title, or by the cut title
	 * when none of those finds any (spec #179, "Matching").
	 */
	candidates(song: Song): Song[] {
		const found = new Map<string, FileRow>();
		const add = (rows: FileRow[]) => {
			for (const row of rows) found.set(row.path, row);
		};
		add(this.withId("isrc", song.isrc));
		add(this.withId("musicbrainz", song.id.musicbrainz));
		add(this.withTitle(song.title));
		const cut = cutTitle(song.title);
		if (found.size === 0 && cut !== song.title) add(this.withTitle(cut));
		return [...found.values()].map(songOf);
	}

	private withId(column: "isrc" | "musicbrainz", value: string | undefined): FileRow[] {
		if (!value) return [];
		return this.db
			.query<FileRow, [string, number]>(
				`SELECT * FROM files WHERE ${column} = ? ORDER BY path LIMIT ?`,
			)
			.all(value, ID_CANDIDATE_LIMIT);
	}

	/**
	 * The files whose title shares `title`'s normalised form or its core, so a decoration on either
	 * side doesn't hide a file.
	 */
	private withTitle(title: string): FileRow[] {
		// An empty key is NULL, which equals nothing, so it never finds every file without one.
		return this.db
			.query<FileRow, [string | null, string | null]>(
				"SELECT * FROM files WHERE title_key = ?1 OR core_title = ?2 ORDER BY path",
			)
			.all(titleKey(title) || null, coreTitle(title) || null);
	}

	close(): void {
		this.db.close(true);
	}
}

function songOf(row: FileRow): Song {
	return Song.parse({
		title: row.title,
		artists: JSON.parse(row.artists),
		album: row.album,
		date: row.date,
		isrc: row.isrc,
		durationMs: row.duration_ms,
		location: toFileUri(row.path),
		id: row.musicbrainz ? { musicbrainz: row.musicbrainz } : {},
	});
}

import { Database, SQLiteError } from "bun:sqlite";
import { existsSync, mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import type { Log } from "@ultrasonics/plugin-sdk";

/** The store's file in the plugin's `configDir` (spec #262, "What the output keeps on disk"). */
export const STORE_FILE = "youtube.db";

/** The tables' version, in `PRAGMA user_version`. A change to the tables migrates up from here. */
export const STORE_VERSION = 1;

/** How long a run waits for another run's write before failing, as the music index does. */
const BUSY_TIMEOUT_MS = 30_000;

/**
 * `matches`: a song's key → its video, or `null` for a search that found none. `quota`: what the
 * output spent on each Pacific day, of which only today's row is kept.
 */
const SCHEMA = `
	CREATE TABLE matches (
		song_key TEXT PRIMARY KEY,
		video_id TEXT,
		checked_at INTEGER NOT NULL
	);
	CREATE TABLE quota (
		day TEXT PRIMARY KEY,
		searches INTEGER NOT NULL DEFAULT 0,
		write_units INTEGER NOT NULL DEFAULT 0,
		searches_exhausted INTEGER NOT NULL DEFAULT 0,
		units_exhausted INTEGER NOT NULL DEFAULT 0
	);
`;

/** A store this plugin can't read: damaged, or written by a later version. */
class Unusable extends Error {}

function isUnusable(error: unknown): boolean {
	return (
		error instanceof Unusable ||
		(error instanceof SQLiteError &&
			(error.code === "SQLITE_NOTADB" || error.code === "SQLITE_CORRUPT"))
	);
}

/**
 * Opens `<configDir>/youtube.db`, the match cache and quota ledger every applet of the account
 * shares. It is not a cache to rebuild, since its matches cost days of searches, so a file that
 * can't be used is renamed aside with a `warn`, never deleted, and the store starts empty.
 */
export function openStore(configDir: string, now: number, log: Log): Database {
	mkdirSync(configDir, { recursive: true });
	const path = join(configDir, STORE_FILE);
	try {
		return prepare(path);
	} catch (error) {
		if (!isUnusable(error)) throw error;
		const aside = `${path}.unusable-${now}`;
		for (const suffix of ["", "-wal", "-shm"]) {
			if (existsSync(`${path}${suffix}`)) renameSync(`${path}${suffix}`, `${aside}${suffix}`);
		}
		log.warn(
			`The YouTube store ${path} could not be read, so it was moved to ${aside} and a new one started. Songs matched before will be searched again.`,
		);
		return prepare(path);
	}
}

function prepare(path: string): Database {
	const db = new Database(path, { create: true, strict: true });
	try {
		db.run(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
		db.run("PRAGMA journal_mode = WAL");
		db.transaction(() => {
			const version =
				db.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version ?? 0;
			if (version === STORE_VERSION) return;
			if (version !== 0) throw new Unusable(`version ${version}`);
			db.run(SCHEMA);
			db.run(`PRAGMA user_version = ${STORE_VERSION}`);
		}).immediate();
		return db;
	} catch (error) {
		db.close(true);
		throw error;
	}
}

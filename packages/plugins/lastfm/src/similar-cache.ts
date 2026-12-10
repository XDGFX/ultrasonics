import { Database, SQLiteError } from "bun:sqlite";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Log } from "@ultrasonics/plugin-sdk";
import { z } from "zod";
import { type Answer, SimilarTrack } from "./similar-tracks.ts";

/** The cache's file in the plugin's `configDir`, which is one account's (spec #271, "The cache"). */
export const cacheFile = "similar.db";

/** How long an answer is served: Last.fm asks that cached data be regularly refreshed (§4.3.4). */
export const answerLifetimeMs = 7 * 24 * 60 * 60 * 1000;

/** The most seeds the file holds, about 20 MB, under the terms' 50 MB cap (§4.3.4). */
export const cacheCapacity = 5_000;

/** Bumped whenever the table changes: the file is a cache, rebuilt rather than migrated. */
const layoutVersion = 1;

/** How long a run waits for another run's write before failing (ADR-0011 §5). */
const busyTimeoutMs = 30_000;

/** One row a seed: `tracks` is its similar tracks as JSON, or `NULL` when Last.fm doesn't know it. */
const layout = `
	CREATE TABLE answers (
		seed TEXT PRIMARY KEY,
		fetched_at INTEGER NOT NULL,
		tracks TEXT
	);
	CREATE INDEX answers_fetched_at ON answers (fetched_at);
`;

const Tracks = z.array(SimilarTrack);

/** A row's tracks, or `undefined` when they aren't what this version wrote. */
function parseTracks(json: string): SimilarTrack[] | undefined {
	try {
		return Tracks.safeParse(JSON.parse(json)).data;
	} catch {
		return undefined;
	}
}

/** Whether `error` is SQLite's or the file system's, rather than a fault in this code. */
function isStorageError(error: unknown): error is Error & { code: string } {
	return error instanceof Error && typeof (error as { code?: unknown }).code === "string";
}

/** Whether `error` says the file isn't a usable SQLite database. */
function isDamaged(error: unknown): boolean {
	return (
		error instanceof SQLiteError &&
		(error.code === "SQLITE_NOTADB" || error.code === "SQLITE_CORRUPT")
	);
}

/**
 * What Last.fm answered for each seed, kept between runs in the plugin's own file. It holds no URL,
 * image or API key (spec #271, "The cache"). It is a cache: a damaged file or another layout is
 * rebuilt, never migrated. The handle never leaves the handler that opened it.
 */
export class SimilarCache {
	readonly #db: Database;
	readonly #now: () => number;
	readonly #log: Log;
	#failed = false;

	private constructor(db: Database, now: () => number, log: Log) {
		this.#db = db;
		this.#now = now;
		this.#log = log;
	}

	/**
	 * Opens `<configDir>/similar.db`, with `now` as the clock answers are dated by, and drops the
	 * answers past their lifetime. A damaged file is deleted and rebuilt with a `warn`; one that
	 * can't be opened at all leaves the run with a cache that lasts only as long as it does.
	 */
	static open(configDir: string, now: () => number, log: Log): SimilarCache {
		const path = join(configDir, cacheFile);
		try {
			mkdirSync(configDir, { recursive: true });
			try {
				return SimilarCache.#prepare(path, now, log);
			} catch (error) {
				if (!isDamaged(error)) throw error;
				log.warn(
					`The similar-songs cache ${path} was damaged, so it was deleted and is being rebuilt.`,
				);
				for (const suffix of ["", "-wal", "-shm"]) rmSync(`${path}${suffix}`, { force: true });
				return SimilarCache.#prepare(path, now, log);
			}
		} catch (error) {
			if (!isStorageError(error)) throw error;
			log.warn(
				`The similar-songs cache ${path} can't be opened (${error.code}), so this run keeps its answers only until it ends.`,
			);
			return SimilarCache.#prepare(":memory:", now, log);
		}
	}

	static #prepare(path: string, now: () => number, log: Log): SimilarCache {
		const db = new Database(path, { create: true, strict: true });
		try {
			db.run(`PRAGMA busy_timeout = ${busyTimeoutMs}`);
			db.run("PRAGMA journal_mode = WAL");
			// A cache can lose its last answers to a power cut, so no put waits for the disk.
			db.run("PRAGMA synchronous = NORMAL");
			const expired = db
				.transaction(() => {
					const version = db.query<{ user_version: number }, []>("PRAGMA user_version").get();
					if (version?.user_version !== layoutVersion) {
						if (version?.user_version !== 0) {
							log.warn(
								`The similar-songs cache ${path} was written by another version of this plugin, so it is being rebuilt.`,
							);
						}
						db.run("DROP TABLE IF EXISTS answers");
						db.run(layout);
						db.run(`PRAGMA user_version = ${layoutVersion}`);
					}
					return db.run("DELETE FROM answers WHERE fetched_at < ?", [now() - answerLifetimeMs])
						.changes;
				})
				.immediate();
			if (expired > 0) {
				const days = answerLifetimeMs / (24 * 60 * 60 * 1000);
				log.debug(`Dropped ${expired} answers older than ${days} days from the cache.`);
			}
			return new SimilarCache(db, now, log);
		} catch (error) {
			db.close(true);
			throw error;
		}
	}

	/** The answer kept for `seed`, a `trackKey`, or `undefined` when there is none to serve. */
	get(seed: string): Answer | undefined {
		const row = this.#tolerate(() =>
			this.#db
				.query<{ tracks: string | null }, [string, number]>(
					"SELECT tracks FROM answers WHERE seed = ? AND fetched_at >= ?",
				)
				.get(seed, this.#now() - answerLifetimeMs),
		);
		if (!row) return undefined;
		return row.tracks === null ? "unknown" : parseTracks(row.tracks);
	}

	/** Keeps `answer` for `seed`, dated now. */
	put(seed: string, answer: Answer): void {
		this.#tolerate(() =>
			this.#db.run("INSERT OR REPLACE INTO answers (seed, fetched_at, tracks) VALUES (?, ?, ?)", [
				seed,
				this.#now(),
				answer === "unknown" ? null : JSON.stringify(answer),
			]),
		);
	}

	/** Drops the oldest answers past `cacheCapacity`, then closes the file. */
	close(): void {
		this.#tolerate(() =>
			this.#db.run(
				`DELETE FROM answers WHERE rowid IN (
					SELECT rowid FROM answers ORDER BY fetched_at DESC, rowid DESC LIMIT -1 OFFSET ?
				)`,
				[cacheCapacity],
			),
		);
		this.#db.close(true);
	}

	/**
	 * Runs `use`, or gives `undefined` when the file fails under it: a cache that stops working
	 * costs requests, never the run. The first failure is warned of, and the rest are not.
	 */
	#tolerate<T>(use: () => T): T | undefined {
		try {
			return use();
		} catch (error) {
			if (!isStorageError(error)) throw error;
			if (!this.#failed) {
				this.#failed = true;
				this.#log.warn(
					`The similar-songs cache failed (${error.code}), so this run asks Last.fm about the songs it can't read or keep.`,
				);
			}
			return undefined;
		}
	}
}

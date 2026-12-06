import type { Database } from "bun:sqlite";
import type { Log, Song } from "@ultrasonics/plugin-sdk";
import { z } from "zod";
import type { QuotaLedger } from "./quota-ledger.ts";
import { maxResults, type YouTubeClient, YouTubeError } from "./youtube-client.ts";

const dayMs = 24 * 3600 * 1000;

/**
 * YouTube's developer policies let a client keep API data for 30 days, then "either delete or
 * refresh" it. A cached video is refreshed once it is older than 25 days, which gives a daily
 * applet five runs to do so (spec #262, decision 10).
 */
export const cacheAges = { refreshMs: 25 * dayMs, keepMs: 30 * dayMs } as const;

/** The key a song's match is cached under, shared by every applet of the account (decision 9). */
export function songKey(song: Song): string {
	if (song.isrc !== undefined) return `isrc:${song.isrc}`;
	const [space] = Object.keys(song.id).sort();
	if (space !== undefined) return `${space}:${song.id[space]}`;
	const plain = (text: string) => text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
	return `text:${JSON.stringify([song.title, ...song.artists].map(plain))}`;
}

const VideoIds = z.object({ items: z.array(z.object({ id: z.string() })).nullish() });

/**
 * The account's song → video matches, in the store's `matches` table. A row records a video, or
 * `null` for a search that found none, and when YouTube last vouched for it. No row is used once
 * it is 30 days old.
 */
export class MatchCache {
	readonly #db: Database;
	readonly #now: () => number;
	/** Keys whose search couldn't be made or answered in this run, so it isn't spent on them twice. */
	readonly #unanswered = new Set<string>();

	constructor(db: Database, now: () => number) {
		this.#db = db;
		this.#now = now;
	}

	/**
	 * The cached answer for `key`: a video id, `null` for a recorded non-match, or `undefined` when
	 * there is no row under 30 days old.
	 */
	lookup(key: string): string | null | undefined {
		const row = this.#db
			.query<{ video_id: string | null }, [string, number]>(
				"SELECT video_id FROM matches WHERE song_key = ? AND checked_at > ?",
			)
			.get(key, this.#now() - cacheAges.keepMs);
		return row === null ? undefined : row.video_id;
	}

	/** Records `videoId`, or `null` for no match, as `key`'s answer as of now. */
	remember(key: string, videoId: string | null): void {
		this.#db.run(
			`INSERT INTO matches (song_key, video_id, checked_at) VALUES (?, ?, ?)
			ON CONFLICT (song_key) DO UPDATE SET video_id = excluded.video_id, checked_at = excluded.checked_at`,
			[key, videoId, this.#now()],
		);
	}

	/** Whether a search for `key` has already gone unanswered in this run. */
	unanswered(key: string): boolean {
		return this.#unanswered.has(key);
	}

	/** Records that no answer for `key` could be had in this run; nothing is stored. */
	leaveUnanswered(key: string): void {
		this.#unanswered.add(key);
	}

	/** Deletes `key`'s match to `videoId`, which YouTube no longer has, so the song is searched again. */
	forget(key: string, videoId: string): void {
		this.#db.run("DELETE FROM matches WHERE song_key = ? AND video_id = ?", [key, videoId]);
	}

	/**
	 * Checks each video cached under `keys` and older than 25 days against YouTube, 50 to a
	 * `videos.list?part=id` call: one YouTube answers for is vouched for afresh, and one it omits is
	 * deleted, so its songs are searched again. When a call can't be made, its rows stay, and are
	 * used while under 30 days old. Nothing is sent once Google has refused the day's units.
	 */
	async refresh(
		client: YouTubeClient,
		ledger: QuotaLedger,
		keys: Iterable<string>,
		log: Log,
	): Promise<void> {
		const stale = this.#staleVideos([...new Set(keys)]);
		for (let start = 0; start < stale.length; start += maxResults) {
			if (ledger.unitsExhausted()) return;
			const batch = stale.slice(start, start + maxResults);
			let found: z.output<typeof VideoIds>;
			try {
				found = await client.get(VideoIds, "/videos", { part: "id", id: batch.join(",") });
			} catch (error) {
				if (!(error instanceof YouTubeError)) throw error;
				if (error.code === "invalid-credentials" || error.code === "rate-limited") throw error;
				if (error.code === "quota" && error.bucket !== undefined) ledger.exhaust(error.bucket);
				log.debug(`Could not check ${batch.length} cached YouTube matches: ${error.message}`);
				continue;
			}
			const present = new Set((found.items ?? []).map((item) => item.id));
			this.#db.transaction(() => {
				for (const video of batch) {
					if (present.has(video)) {
						this.#db.run(
							"UPDATE matches SET checked_at = ? WHERE video_id = ? AND checked_at > ?",
							[this.#now(), video, this.#now() - cacheAges.keepMs],
						);
					} else {
						this.#db.run("DELETE FROM matches WHERE video_id = ?", [video]);
					}
				}
			})();
		}
	}

	/** Deletes every row 30 days old or older, whether or not any song still asks for it. */
	purge(): void {
		this.#db.run("DELETE FROM matches WHERE checked_at <= ?", [this.#now() - cacheAges.keepMs]);
	}

	/** The videos cached under `keys` that are due a refresh and may still be used. */
	#staleVideos(keys: string[]): string[] {
		const now = this.#now();
		const query = this.#db.query<{ video_id: string }, [string, number, number]>(
			`SELECT video_id FROM matches
			WHERE song_key = ? AND video_id IS NOT NULL AND checked_at < ? AND checked_at > ?`,
		);
		const videos = keys.flatMap((key) =>
			query.all(key, now - cacheAges.refreshMs, now - cacheAges.keepMs).map((row) => row.video_id),
		);
		return [...new Set(videos)];
	}
}

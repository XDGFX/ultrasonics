import type { Log } from "@ultrasonics/plugin-sdk";
import { z } from "zod";
import { type LastfmClient, LastfmError } from "./lastfm-client.ts";
import { similarLimit } from "./modifier-settings.ts";
import type { SimilarCache } from "./similar-cache.ts";
import { songOf, trackKey, tracksOf } from "./track.ts";

/** A song Last.fm is asked about: its first artist and its title, as the song dict holds them. */
export interface Seed {
	artist: string;
	title: string;
}

/** One track of an answer, as far as the modifier uses it and the cache keeps it. */
export const SimilarTrack = z.object({
	title: z.string(),
	artist: z.string(),
	durationMs: z.number().optional(),
	/** Last.fm's score of how alike the track and the seed are, on a scale its page doesn't state. */
	match: z.number(),
});
export type SimilarTrack = z.infer<typeof SimilarTrack>;

/** What Last.fm said of a seed: its similar tracks, or that it doesn't know the seed. */
export type Answer = SimilarTrack[] | "unknown";

/** A seed's answer in one run, and whether the cache gave it or a request did. */
export interface Found {
	answer: Answer;
	cached: boolean;
}

const Match = z.object({ match: z.union([z.number(), z.string()]) });

/** A track's `match`, a number or a numeric string; anything else counts as 0. */
function matchOf(raw: unknown): number {
	const match = Number(Match.safeParse(raw).data?.match);
	return Number.isFinite(match) ? match : 0;
}

/** One track of an answer, or `undefined` when it has no title or no artist. */
function similarTrackOf(raw: unknown): SimilarTrack | undefined {
	const song = songOf(raw);
	const artist = song?.artists[0];
	if (!song || artist === undefined) return undefined;
	const track: SimilarTrack = { title: song.title, artist, match: matchOf(raw) };
	if (typeof song.durationMs === "number") track.durationMs = song.durationMs;
	return track;
}

/** The answer's tracks: a list, a lone track as an object, or no `track` at all. */
const Similar = z
	.object({ similartracks: z.object({ track: z.unknown().optional() }) })
	.transform(({ similartracks: { track } }) =>
		tracksOf(track).flatMap((raw) => similarTrackOf(raw) ?? []),
	);

/**
 * The most requests one run makes. Run daily that is 15% of the 50,000 a month Last.fm's API terms
 * allow (§4.4), and at one a second it takes four of the run's 60 minutes (spec #271). It is
 * checked before each seed, so the last seed's request may still be asked again past it.
 */
export const requestCeiling = 250;

/**
 * Last.fm's similar tracks for each seed of one run. A seed the cache holds costs no request, and
 * any other is asked about once.
 */
export class SimilarAnswers {
	readonly #client: LastfmClient;
	readonly #cache: SimilarCache;
	readonly #log: Log;
	readonly #found = new Map<string, Found>();
	readonly #unasked = new Set<string>();

	constructor(client: LastfmClient, cache: SimilarCache, log: Log) {
		this.#client = client;
		this.#cache = cache;
		this.#log = log;
	}

	/** How many requests the answers have cost Last.fm so far. */
	get requests(): number {
		return this.#client.requests;
	}

	/** How many seeds went unasked because the run had reached `requestCeiling`. */
	get unasked(): number {
		return this.#unasked.size;
	}

	/**
	 * What Last.fm says of `seed`, from the cache where it holds the seed and from a request where
	 * it doesn't, or `"unasked"` once the run has made `requestCeiling` requests. Any failure but
	 * an unknown track is thrown, and fails the run.
	 */
	async of(seed: Seed): Promise<Found | "unasked"> {
		const key = trackKey(seed.artist, seed.title);
		const known = this.#found.get(key);
		if (known !== undefined) return known;
		const kept = this.#cache.get(key);
		if (kept === undefined && this.#client.requests >= requestCeiling) {
			this.#unasked.add(key);
			return "unasked";
		}
		const found = { answer: kept ?? (await this.#ask(seed)), cached: kept !== undefined };
		if (!found.cached) this.#cache.put(key, found.answer);
		if (found.answer === "unknown") {
			this.#log.debug(`Last.fm doesn't know "${seed.title}" by ${seed.artist}`);
		}
		this.#found.set(key, found);
		return found;
	}

	/** One request, by artist and title and never by `mbid` (spec #271, decision 8). */
	async #ask(seed: Seed): Promise<Answer> {
		try {
			return await this.#client.call(Similar, "track.getSimilar", {
				artist: seed.artist,
				track: seed.title,
				autocorrect: "1",
				limit: String(similarLimit),
			});
		} catch (error) {
			if (!(error instanceof LastfmError) || error.code !== "track-not-found") throw error;
			return "unknown";
		}
	}
}

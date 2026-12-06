import type { Log } from "@ultrasonics/plugin-sdk";
import { z } from "zod";
import { type LastfmClient, LastfmError } from "./lastfm-client.ts";
import { similarLimit } from "./modifier-settings.ts";
import { songOf, trackKey, tracksOf } from "./track.ts";

/** A song Last.fm is asked about: its first artist and its title, as the song dict holds them. */
export interface Seed {
	artist: string;
	title: string;
}

/** One track of an answer, as far as the modifier uses it. */
export interface SimilarTrack {
	title: string;
	artist: string;
	durationMs?: number;
	/** Last.fm's score of how alike the track and the seed are, on a scale its page doesn't state. */
	match: number;
}

/** What Last.fm said of a seed: its similar tracks, or that it doesn't know the seed. */
export type Answer = SimilarTrack[] | "unknown";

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

/** Last.fm's similar tracks for each seed of one run, each seed asked about once. */
export class SimilarAnswers {
	readonly #client: LastfmClient;
	readonly #log: Log;
	readonly #answers = new Map<string, Answer>();
	readonly #unasked = new Set<string>();

	constructor(client: LastfmClient, log: Log) {
		this.#client = client;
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
	 * What Last.fm says of `seed`, or `"unasked"` once the run has made `requestCeiling` requests.
	 * Any failure but an unknown track is thrown, and fails the run.
	 */
	async of(seed: Seed): Promise<Answer | "unasked"> {
		const key = trackKey(seed.artist, seed.title);
		const known = this.#answers.get(key);
		if (known !== undefined) return known;
		if (this.#client.requests >= requestCeiling) {
			this.#unasked.add(key);
			return "unasked";
		}
		const answer = await this.#ask(seed);
		this.#answers.set(key, answer);
		return answer;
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
			this.#log.debug(`Last.fm doesn't know "${seed.title}" by ${seed.artist}`);
			return "unknown";
		}
	}
}

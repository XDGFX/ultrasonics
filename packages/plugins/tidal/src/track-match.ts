import { bestMatch } from "@ultrasonics/matcher";
import { type Log, Song } from "@ultrasonics/plugin-sdk";
import { searchQueries } from "./search-query.ts";
import { isrcsPerLookup, type TidalClient, TidalError } from "./tidal-client.ts";

/** Logged once per call when Tidal won't let this app look tracks up by ISRC. */
export const isrcLookupRefused =
	"Tidal doesn't let this app look tracks up by ISRC, so songs are found by search.";

/**
 * Finds the Tidal track each song is, for one output call (spec #265, "Matching a song"): by its
 * own id, then by ISRC, then by search. What a lookup or a search found is remembered for the call
 * only, so a song in two playlists costs its requests once and nothing outlives the call
 * (decision 12).
 */
export class TrackFinder {
	readonly #client: TidalClient;
	readonly #countryCode: string;
	readonly #log: Log;
	/** Off once Tidal refuses the lookup, for the rest of the call (decision 5). */
	#lookupOn = true;
	/** The tracks each ISRC asked for was answered with; absent until it has been answered. */
	readonly #byIsrc = new Map<string, Song[]>();
	/** What each search query found, or why Tidal couldn't answer it. */
	readonly #byQuery = new Map<string, Song[] | TidalError>();

	constructor(client: TidalClient, countryCode: string, log: Log) {
		this.#client = client;
		this.#countryCode = countryCode;
		this.#log = log;
	}

	/** The id of the Tidal track each song is, by position; `undefined` where none was found. */
	async find(songs: readonly Song[]): Promise<(string | undefined)[]> {
		const unasked = new Set(
			songs.flatMap((song) =>
				ownId(song) === undefined && song.isrc !== undefined && !this.#byIsrc.has(song.isrc)
					? [song.isrc]
					: [],
			),
		);
		const isrcs = [...unasked];
		for (let start = 0; start < isrcs.length && this.#lookupOn; start += isrcsPerLookup) {
			await this.#lookUp(isrcs.slice(start, start + isrcsPerLookup));
		}
		const found: (string | undefined)[] = [];
		for (const song of songs) found.push(await this.#findOne(song));
		return found;
	}

	async #findOne(song: Song): Promise<string | undefined> {
		const own = ownId(song);
		if (own !== undefined) return own;
		const byIsrc = song.isrc === undefined ? undefined : this.#byIsrc.get(song.isrc);
		if (byIsrc !== undefined && byIsrc.length > 0)
			return bestMatch(song, byIsrc)?.candidate.id.tidal;
		for (const query of searchQueries(song)) {
			const candidates = await this.#search(query, song);
			// A search Tidal couldn't answer ends the song's searching: it is unmatched.
			if (candidates === undefined) return undefined;
			const match = bestMatch(song, candidates)?.candidate.id.tidal;
			if (match !== undefined) return match;
		}
		return undefined;
	}

	/** The tracks a search finds, as songs, or `undefined` when Tidal couldn't answer it. */
	async #search(query: string, song: Song): Promise<Song[] | undefined> {
		let found = this.#byQuery.get(query);
		if (found === undefined) {
			try {
				const tracks = await this.#client.search(query, this.#countryCode);
				found = tracks.flatMap((track) => Song.safeParse(track).data ?? []);
			} catch (error) {
				// A search Tidal rejects is one odd song, never an expired token.
				if (!(error instanceof TidalError) || !isSearchFailure(error.status ?? 0)) throw error;
				found = error;
			}
			this.#byQuery.set(query, found);
		}
		if (Array.isArray(found)) return found;
		this.#log.debug(`Tidal could not search for "${song.title}": ${found.message}`);
		return undefined;
	}

	async #lookUp(isrcs: string[]): Promise<void> {
		let lookup: Awaited<ReturnType<TidalClient["lookUpIsrcs"]>>;
		try {
			lookup = await this.#client.lookUpIsrcs(isrcs, this.#countryCode);
		} catch (error) {
			// Tidal failing one lookup leaves its songs unmatched by ISRC, and the next may work.
			if (error instanceof TidalError && (error.status ?? 0) >= 500) {
				this.#log.debug(`Tidal could not look up ${isrcs.length} ISRCs: ${error.message}`);
				return;
			}
			throw error;
		}
		if (!lookup.available) {
			this.#lookupOn = false;
			this.#log.info(isrcLookupRefused);
			return;
		}
		for (const isrc of isrcs) this.#byIsrc.set(isrc, []);
		for (const found of lookup.songs) {
			const candidate = Song.safeParse(found).data;
			const tracks = candidate?.isrc === undefined ? undefined : this.#byIsrc.get(candidate.isrc);
			if (candidate !== undefined && tracks !== undefined) tracks.push(candidate);
		}
	}
}

/** A search Tidal rejected or failed on, which leaves only that song unmatched. */
const isSearchFailure = (status: number) => status === 400 || status >= 500;

/** A song's own Tidal id, used as it is with no lookup. */
function ownId(song: Song): string | undefined {
	const id = song.id.tidal?.trim();
	return id ? id : undefined;
}

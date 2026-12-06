import { bestMatch } from "@ultrasonics/matcher";
import { type Log, Song } from "@ultrasonics/plugin-sdk";
import { z } from "zod";
import { fieldQueries } from "./search-query.ts";
import { type SpotifyClient, SpotifyError } from "./spotify-client.ts";
import { emptyTally, songOf } from "./track.ts";

/** Results asked of one search, which is the most Spotify gives. */
const searchLimit = "10";

const trackId = /^[A-Za-z0-9]{22}$/;

const SearchResults = z.object({ tracks: z.object({ items: z.array(z.unknown()) }) });

/**
 * The id of the Spotify track `song` is, or `undefined` when none was found (spec #183, "Matching
 * a song").
 */
export async function findTrack(
	client: SpotifyClient,
	song: Song,
	log: Log,
): Promise<string | undefined> {
	const own = song.id.spotify;
	// Used unchecked: Spotify has no batch lookup left, and a stale id shows when it is added.
	if (own !== undefined && trackId.test(own)) return own;
	const queries = [
		...(song.isrc === undefined ? [] : [`isrc:${song.isrc}`]),
		...fieldQueries(song),
	];
	for (const q of queries) {
		const candidates = await search(client, q, song, log);
		// A search Spotify couldn't answer ends the song's searching: it is unmatched.
		if (candidates === undefined) return undefined;
		if (candidates.length > 0) return bestMatch(song, candidates)?.candidate.id.spotify;
	}
	return undefined;
}

/** The tracks a search finds, as songs, or `undefined` when Spotify couldn't answer it. */
async function search(
	client: SpotifyClient,
	q: string,
	song: Song,
	log: Log,
): Promise<Song[] | undefined> {
	let found: z.output<typeof SearchResults>;
	try {
		found = await client.get(SearchResults, "/search", { type: "track", limit: searchLimit, q });
	} catch (error) {
		// A search Spotify rejects is one odd song, never an expired token (v1 #56).
		if (error instanceof SpotifyError && (error.status === 400 || (error.status ?? 0) >= 500)) {
			log.debug(`Spotify could not search for "${song.title}": ${error.message}`);
			return undefined;
		}
		throw error;
	}
	return found.tracks.items.flatMap((track) => {
		const candidate = Song.safeParse(songOf({ item: track }, emptyTally())).data;
		return candidate?.id.spotify === undefined ? [] : [candidate];
	});
}

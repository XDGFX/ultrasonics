import { MatchIndex } from "@ultrasonics/matcher";
import type { Log, Playlist, PlaylistInput, Song } from "@ultrasonics/plugin-sdk";
import type { LastfmClient } from "./lastfm-client.ts";
import { type ModifierSettings, sourceName } from "./modifier-settings.ts";
import type { SimilarCache } from "./similar-cache.ts";
import { requestCeiling, type Seed, SimilarAnswers, type SimilarTrack } from "./similar-tracks.ts";
import { trackKey } from "./track.ts";

/**
 * Whether a playlist's name is one `template` gives, which marks it as this modifier's own work
 * from an earlier run. Left alone, it would breed "Gym (similar) (similar)" and double the
 * requests each run (spec #271, decision 4).
 */
function fitsTemplate(name: string, template: string): boolean {
	const lower = name.trim().toLowerCase();
	const [before = "", after] = template.toLowerCase().split(sourceName);
	if (after === undefined) return lower === before;
	return (
		lower.length >= before.length + after.length &&
		lower.startsWith(before) &&
		lower.endsWith(after)
	);
}

/**
 * The songs Last.fm is asked about: at most `most` of those with an artist, evenly spaced in
 * playlist order so the same playlist always gives the same ones (spec #271, decision 5).
 */
function seedsOf(songs: readonly Song[], most: number): Seed[] {
	// A song the playlist holds twice is one seed: one place in the spacing, and one vote.
	const once = new Map<string, Seed>();
	for (const song of songs) {
		const [artist] = song.artists;
		if (artist === undefined) continue;
		const key = trackKey(artist, song.title);
		if (!once.has(key)) once.set(key, { artist, title: song.title });
	}
	const usable = [...once.values()];
	if (usable.length <= most) return usable;
	return Array.from(
		{ length: most },
		(_, index) => usable[Math.floor((index * usable.length) / most)] as Seed,
	);
}

/** A similar track as a song. It carries no `id`: Last.fm's `mbid` isn't documented as a recording's. */
function songOfTrack(track: SimilarTrack): Song {
	const song: Song = { title: track.title, artists: [track.artist], id: {} };
	if (track.durationMs !== undefined) song.durationMs = track.durationMs;
	return song;
}

/** What Last.fm said of a playlist's seeds, ranked. */
interface Ranking {
	/** Every similar track, the highest sum of `match` first. */
	tracks: SimilarTrack[];
	askedAbout: number;
	/** How many of those the cache answered, at no request. */
	cached: number;
	unknown: number;
}

/** Asks about each seed and ranks the answers by the sum of `match` (spec #271, decision 6). */
async function rank(seeds: readonly Seed[], answers: SimilarAnswers): Promise<Ranking> {
	const scores = new Map<string, { track: SimilarTrack; score: number }>();
	let cached = 0;
	let unknown = 0;
	let unasked = 0;
	for (const seed of seeds) {
		const found = await answers.of(seed);
		if (found === "unasked") {
			unasked += 1;
			continue;
		}
		if (found.cached) cached += 1;
		if (found.answer === "unknown") {
			unknown += 1;
			continue;
		}
		for (const track of found.answer) {
			const key = trackKey(track.artist, track.title);
			const seen = scores.get(key);
			if (seen) seen.score += track.match;
			else scores.set(key, { track, score: track.match });
		}
	}
	// The sort is stable, so tracks that tie stay in the order they were first seen in.
	const ranked = [...scores.values()].sort((a, b) => b.score - a.score);
	const askedAbout = seeds.length - unasked;
	return { tracks: ranked.map(({ track }) => track), askedAbout, cached, unknown };
}

/**
 * The first `count` of `tracks` that `source` doesn't hold, each song once, with how many it held.
 * The matcher decides what one song is, as it does for the outputs (spec #271, decision 7).
 */
function pick(tracks: readonly SimilarTrack[], source: Playlist, count: number) {
	const held = new MatchIndex();
	held.add(source.songs);
	// Apart from `held`, so a second entry for a song already taken isn't counted as one it held.
	const picked = new MatchIndex();
	const taken: Song[] = [];
	let dropped = 0;
	for (const track of tracks) {
		if (taken.length >= count) break;
		const song = songOfTrack(track);
		if (held.hasMatch(song)) {
			dropped += 1;
			continue;
		}
		if (picked.hasMatch(song)) continue;
		picked.add([song]);
		taken.push(song);
	}
	return { taken, dropped };
}

/** The playlist of songs similar to `source`'s, or `undefined` when there is none to make. */
async function similarPlaylist(
	source: Playlist,
	settings: ModifierSettings,
	answers: SimilarAnswers,
	log: Log,
): Promise<PlaylistInput | undefined> {
	if (fitsTemplate(source.name, settings.name)) {
		log.info(
			`Left out "${source.name}": its name is one "${settings.name}" gives, so an earlier run of this modifier made it.`,
		);
		return undefined;
	}
	const seeds = seedsOf(source.songs, settings.seeds);
	if (seeds.length === 0) {
		log.info(`Left out "${source.name}": it has no song with an artist to ask Last.fm about.`);
		return undefined;
	}
	const { tracks, askedAbout, cached, unknown } = await rank(seeds, answers);
	const { taken, dropped } = pick(tracks, source, settings.count);
	const counts = `Songs asked about: ${askedAbout}; answered from the cache: ${cached}; unknown to Last.fm: ${unknown}; similar songs added: ${taken.length}; dropped as already in the playlist: ${dropped}.`;
	if (taken.length === 0) {
		// An empty or unchanged playlist would wipe what an earlier run wrote through an output.
		const why =
			askedAbout === 0
				? `this run reached its limit of ${requestCeiling} requests before any of its songs was asked about`
				: "Last.fm gave no similar song it doesn't already hold";
		log.warn(`Made no playlist from "${source.name}": ${why}. ${counts}`);
		return undefined;
	}
	const name = settings.name.replace(sourceName, () => source.name).trim();
	log.info(`Made "${name}" from "${source.name}". ${counts}`);
	return {
		name,
		description: `Similar songs from Last.fm, based on "${source.name}".`,
		// Never the source's ids: an output would write over the playlist the seeds came from.
		id: {},
		songs: settings.keepOriginals ? [...source.songs, ...taken] : taken,
	};
}

/**
 * Makes a playlist of similar songs from each of `playlists`, and returns only those: no source
 * passes through (spec #271, "What the modifier does").
 */
export async function findSimilar(
	client: LastfmClient,
	cache: SimilarCache,
	settings: ModifierSettings,
	playlists: readonly Playlist[],
	log: Log,
): Promise<{ playlists: PlaylistInput[] }> {
	const answers = new SimilarAnswers(client, cache, log);
	const made: PlaylistInput[] = [];
	for (const source of playlists) {
		const playlist = await similarPlaylist(source, settings, answers, log);
		if (playlist) made.push(playlist);
	}
	if (answers.unasked > 0) {
		log.warn(
			`Stopped asking Last.fm at this run's limit of ${requestCeiling} requests. Songs not asked about: ${answers.unasked}.`,
		);
	}
	log.info(`Requests made to Last.fm this run: ${answers.requests}.`);
	return { playlists: made };
}

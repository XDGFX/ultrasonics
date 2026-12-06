import type { Log, OutputResult, Playlist, PlaylistResult, Song } from "@ultrasonics/plugin-sdk";
import { z } from "zod";
import { type MatchCache, songKey } from "./match-cache.ts";
import type { OutputSettings } from "./output-settings.ts";
import type { LinksLocation } from "./playlist-links.ts";
import { Targets } from "./playlist-target.ts";
import { plural } from "./plural.ts";
import { dailyCaps, type QuotaLedger, writeCost } from "./quota-ledger.ts";
import { searchVideo } from "./video-search.ts";
import { type YouTubeClient, YouTubeError } from "./youtube-client.ts";

/** YouTube's longest playlist title and description, in characters. */
const titleLength = 150;
const descriptionLength = 5_000;

/** A video id as YouTube makes them: 11 characters of `A–Z a–z 0–9 _ -`. */
const videoId = /^[A-Za-z0-9_-]{11}$/;

/**
 * Why a song isn't in the playlist. `unsearched` and `waiting` songs are searched for and written
 * by a later run, once the quota resets; the rest are not written at all this run.
 */
type Miss = "no-match" | "no-artist" | "repeat" | "gone" | "full" | "unsearched" | "waiting";

/** How the per-playlist `warn` names each reason, in this order. */
export const missWords: Record<Miss, string> = {
	"no-match": "no match on YouTube",
	"no-artist": "no artist to search by",
	repeat: "a repeat",
	gone: "a video YouTube no longer has",
	full: "the playlist is full",
	unsearched: "waiting for a search",
	waiting: "waiting to be added",
};

/** Whether a later run may yet write the song. */
const waits = (miss: Miss) => miss === "unsearched" || miss === "waiting";

/** The reset line, said wherever songs wait. */
export const resetsAt = "the quota resets at midnight Pacific time";

const Item = z.object({
	id: z.string(),
	contentDetails: z.object({ videoId: z.string().nullish() }).nullish(),
});
const Created = z.object({ id: z.string() });

/** Everything one call of the output shares across its playlists. */
interface OutputCall {
	client: YouTubeClient;
	settings: OutputSettings;
	ledger: QuotaLedger;
	cache: MatchCache;
	log: Log;
}

type Outcome = DistributiveOmit<PlaylistResult, "playlist">;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/**
 * Writes each playlist to YouTube in turn, each inside its own error boundary, spending no more
 * than the ledger allows (spec #262, "Run, per output call"). Running out of quota is a normal end:
 * the songs it had no room for wait for a later run. It throws only when YouTube can't be used at
 * all: a refused token, or a rate limit past the run's allowance.
 */
export async function writePlaylists(
	call: OutputCall,
	playlists: Playlist[],
	location: LinksLocation,
): Promise<OutputResult> {
	const { ledger, log } = call;
	let targets: Targets | undefined;
	if (!ledger.unitsExhausted()) {
		try {
			targets = await Targets.load(call.client, location, log);
		} catch (error) {
			if (!isUnitsQuota(error)) throw error;
			ledger.exhaust("units");
		}
	}
	if (targets !== undefined) {
		const keys = playlists.flatMap((each) => each.songs.flatMap((song) => cacheKey(song) ?? []));
		await call.cache.refresh(call.client, ledger, keys, log);
	}
	const results: PlaylistResult[] = [];
	for (const [position, playlist] of playlists.entries()) {
		const outcome =
			playlist.songs.length === 0
				? ({
						status: "skipped",
						code: "empty",
						message: `"${playlist.name}" has no songs`,
					} as const)
				: targets === undefined || ledger.unitsExhausted()
					? await waitingForQuota(call, playlist)
					: await writeOne(call, targets, playlist);
		results.push({ ...outcome, playlist: position } as PlaylistResult);
	}
	const ofCap = (used: number, cap: number) =>
		`${used.toLocaleString("en-GB")} of ${cap.toLocaleString("en-GB")}`;
	log.info(
		`YouTube used today: ${ofCap(ledger.searches(), dailyCaps.searches)} searches, ${ofCap(ledger.writeUnits(), dailyCaps.writeUnits)} write units`,
	);
	return { playlists: results };
}

/**
 * A playlist not started because Google has refused this day's units. Nothing is sent, so only
 * the songs the cache answers are resolved; every song that could be written waits.
 */
async function waitingForQuota(call: OutputCall, playlist: Playlist): Promise<Outcome> {
	const misses = new Map<number, Miss>();
	const resolved = await resolve(call, playlist.songs, misses);
	for (const song of resolved) misses.set(song.position, "waiting");
	report(call.log, playlist, undefined, 0, misses);
	return quotaExhausted(playlist, [...misses.values()].filter(waits).length);
}

function quotaExhausted(playlist: Playlist, waiting: number): Outcome {
	return {
		status: "skipped",
		code: "quota-exhausted",
		message: `${plural(waiting, "song", "songs")} of "${playlist.name}" wait for YouTube's quota; ${resetsAt}`,
	};
}

/** Whether `error` is Google refusing a request for want of the day's units. */
function isUnitsQuota(error: unknown): boolean {
	return error instanceof YouTubeError && error.code === "quota" && error.bucket === "units";
}

/** A song and the video it is written as, with the cache key it was matched under, if any. */
interface Resolved {
	position: number;
	videoId: string;
	key?: string;
}

/** The song's own YouTube id, when it is one. */
function ownVideo(song: Song): string | undefined {
	const own = song.id.youtube;
	return own !== undefined && videoId.test(own) ? own : undefined;
}

/** The key a song is cached and searched under, or `undefined` when it is neither. */
function cacheKey(song: Song): string | undefined {
	return ownVideo(song) === undefined && song.artists.length > 0 ? songKey(song) : undefined;
}

/**
 * Each song's video, or why it has none (spec #262, "Resolving a song"): its own YouTube id, else
 * the match cache, else one search, written to the cache at once. A song with no artists can't be
 * matched by a search, and a repeat within the playlist is written once. A song the day's searches
 * have no room for waits.
 */
async function resolve(
	call: OutputCall,
	songs: readonly Song[],
	misses: Map<number, Miss>,
): Promise<Resolved[]> {
	const resolved: Resolved[] = [];
	const seen = new Set<string>();
	for (const [position, song] of songs.entries()) {
		const found = await find(call, song);
		if ("miss" in found) misses.set(position, found.miss);
		else if (seen.has(found.videoId)) misses.set(position, "repeat");
		else resolved.push({ position, ...found });
		if ("videoId" in found) seen.add(found.videoId);
	}
	return resolved;
}

/** One song's video, with the key it was cached under, or why it has none. */
async function find(
	call: OutputCall,
	song: Song,
): Promise<{ videoId: string; key?: string } | { miss: Miss }> {
	const own = ownVideo(song);
	if (own !== undefined) return { videoId: own };
	const key = cacheKey(song);
	if (key === undefined) return { miss: "no-artist" };
	let found = call.cache.lookup(key);
	if (found === undefined && !call.cache.unanswered(key)) {
		found = await searchVideo(call.client, call.ledger, song, call.log);
		if (found === undefined) call.cache.leaveUnanswered(key);
		else call.cache.remember(key, found);
	}
	if (found === undefined) return { miss: "unsearched" };
	if (found === null) return { miss: "no-match" };
	return { videoId: found, key };
}

async function writeOne(call: OutputCall, targets: Targets, playlist: Playlist): Promise<Outcome> {
	const { client, ledger, log, settings } = call;
	const target = await targets.resolve(playlist);
	if (target.kind === "ambiguous") {
		const message = `${target.count} of your YouTube playlists are called "${playlist.name}", so it was not written`;
		log.warn(message);
		return { status: "skipped", code: "ambiguous-playlist", message };
	}
	const misses = new Map<number, Miss>();
	let resolved: Resolved[] = [];
	let playlistId = target.kind === "existing" ? target.id : undefined;
	/** The playlist's items by video, as read and then as written. */
	const held = new Map<string, string[]>();
	const hold = (video: string, itemId?: string) =>
		held.set(video, [...(held.get(video) ?? []), ...(itemId === undefined ? [] : [itemId])]);
	const isIn = (song: Resolved) => !misses.has(song.position) && held.has(song.videoId);

	try {
		resolved = await resolve(call, playlist.songs, misses);
		// A search may have spent the day's last units, after which nothing more is sent.
		if (playlistId !== undefined && !ledger.unitsExhausted()) {
			for (const raw of await client.all("/playlistItems", {
				part: "contentDetails",
				playlistId,
			})) {
				const item = Item.safeParse(raw).data;
				const video = item?.contentDetails?.videoId;
				if (item && video) hold(video, item.id);
			}
		} else if (resolved.length > 0 && ledger.reserveWrite(writeCost, writeCost)) {
			// Room for one add after it, so the output never leaves an empty playlist behind.
			playlistId = await create(call, playlist);
			await targets.created(playlist, playlistId);
		}
		if (playlistId !== undefined) {
			await add(call, playlistId, resolved, held, hold, misses);
			const pending =
				[...misses.values()].some(waits) ||
				resolved.some((song) => !isIn(song) && !misses.has(song.position));
			if (
				settings.existing === "update" &&
				target.kind === "existing" &&
				!pending &&
				resolved.some(isIn)
			) {
				await remove(call, resolved, held);
			}
		}
	} catch (error) {
		if (!isUnitsQuota(error)) return failure(log, playlist, error);
		ledger.exhaust("units");
	}

	for (const song of resolved)
		if (!isIn(song) && !misses.has(song.position)) misses.set(song.position, "waiting");
	const inPlaylist = resolved.filter(isIn).length;
	const waiting = [...misses.values()].filter(waits).length;
	if (target.kind === "existing") await targets.link(playlist, target.id);
	report(
		log,
		playlist,
		playlistId === undefined ? undefined : target.kind === "existing" ? target.name : playlist.name,
		inPlaylist,
		misses,
	);
	if (playlistId !== undefined && inPlaylist > 0) {
		return { status: "written", unmatched: [...misses.keys()].sort((a, b) => a - b) };
	}
	if (waiting > 0) return quotaExhausted(playlist, waiting);
	return {
		status: "skipped",
		code: "no-matches",
		message: `Nothing in "${playlist.name}" could be written to YouTube`,
	};
}

/**
 * Adds each resolved video the playlist doesn't hold, in source order and at the end, while the
 * ledger has room; the rest wait (spec #262, "Writing a playlist").
 */
async function add(
	call: OutputCall,
	playlistId: string,
	resolved: Resolved[],
	held: Map<string, string[]>,
	hold: (video: string, itemId?: string) => void,
	misses: Map<number, Miss>,
): Promise<void> {
	const toAdd = resolved.filter((song) => !held.has(song.videoId));
	for (const [index, song] of toAdd.entries()) {
		if (!call.ledger.reserveWrite(writeCost)) return;
		try {
			const item = await call.client.post(
				Created,
				"/playlistItems",
				{ part: "snippet" },
				{
					snippet: {
						playlistId,
						resourceId: { kind: "youtube#video", videoId: song.videoId },
					},
				},
			);
			hold(song.videoId, item.id);
		} catch (error) {
			if (!(error instanceof YouTubeError)) throw error;
			if (error.status === 404 && error.reason === "videoNotFound") {
				misses.set(song.position, "gone");
				// So the next run searches for the song again.
				if (song.key !== undefined) call.cache.forget(song.key, song.videoId);
			} else if (error.status === 409 && error.reason === "videoAlreadyInPlaylist") {
				hold(song.videoId);
			} else if (error.status === 403 && error.reason === "playlistContainsMaximumNumberOfVideos") {
				for (const rest of toAdd.slice(index)) misses.set(rest.position, "full");
				return;
			} else {
				throw error;
			}
		}
	}
}

/**
 * Under `update`, removes each item whose video no resolved song maps to, while the ledger has room.
 * A `404` means it is gone already.
 */
async function remove(
	call: OutputCall,
	resolved: Resolved[],
	held: Map<string, string[]>,
): Promise<void> {
	const wanted = new Set(resolved.map((song) => song.videoId));
	const items = [...held].flatMap(([video, ids]) => (wanted.has(video) ? [] : ids));
	for (const id of items) {
		if (!call.ledger.reserveWrite(writeCost)) return;
		try {
			await call.client.delete("/playlistItems", { id });
		} catch (error) {
			if (!(error instanceof YouTubeError && error.status === 404)) throw error;
		}
	}
}

/** Creates the user's own playlist for `playlist`, holding nothing yet, and answers its id. */
async function create(call: OutputCall, playlist: Playlist): Promise<string> {
	const cut = (text: string, length: number) => [...text].slice(0, length).join("");
	const created = await call.client.post(
		Created,
		"/playlists",
		{ part: "snippet,status" },
		{
			snippet: {
				title: cut(playlist.name, titleLength),
				...(playlist.description
					? { description: cut(playlist.description, descriptionLength) }
					: {}),
			},
			status: { privacyStatus: call.settings.visibility },
		},
	);
	return created.id;
}

function failure(log: Log, playlist: Playlist, error: unknown): Outcome {
	if (error instanceof YouTubeError && error.code === "invalid-credentials") throw error;
	const reason = error instanceof Error ? error.message : String(error);
	log.error(`Could not write "${playlist.name}" to YouTube: ${reason}`);
	// Every later playlist would hit the same wall.
	if (error instanceof YouTubeError && error.code === "rate-limited") throw error;
	return { status: "failed", code: "service-error", message: reason };
}

/**
 * One `warn` counting the songs that didn't reach the playlist, by reason, and one `info` saying
 * how many are in it (spec #262, "Writing a playlist").
 */
function report(
	log: Log,
	playlist: Playlist,
	name: string | undefined,
	inPlaylist: number,
	misses: Map<number, Miss>,
): void {
	const total = playlist.songs.length;
	if (misses.size > 0) {
		const counts = (Object.keys(missWords) as Miss[]).flatMap((miss) => {
			const count = [...misses.values()].filter((each) => each === miss).length;
			return count === 0 ? [] : [`${count} ${missWords[miss]}`];
		});
		log.warn(
			`${misses.size} of ${plural(total, "song", "songs")} in "${playlist.name}" didn't reach YouTube: ${counts.join(", ")}`,
		);
	}
	const waiting = [...misses.values()].filter(waits).length;
	const where =
		name === undefined
			? "YouTube"
			: `the YouTube playlist "${name}"${name === playlist.name ? "" : ` from "${playlist.name}"`}`;
	const wait = waiting === 0 ? "" : `; ${waiting} waiting, and ${resetsAt}`;
	log.info(`${inPlaylist} of ${plural(total, "song", "songs")} are in ${where}${wait}`);
}

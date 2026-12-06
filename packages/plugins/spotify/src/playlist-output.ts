import {
	type Log,
	type OutputResult,
	type Playlist,
	type PlaylistResult,
	withMeta,
} from "@ultrasonics/plugin-sdk";
import { z } from "zod";
import type { LinksLocation } from "./playlist-links.ts";
import { Targets } from "./playlist-target.ts";
import { pageSize, type SpotifyClient, SpotifyError } from "./spotify-client.ts";
import { Entry, plural } from "./track.ts";
import { findTrack } from "./track-match.ts";

/** Track URIs per add or replace request, which is Spotify's limit. */
const batchSize = 100;

/** The output's instance settings. There is no match threshold: the matcher owns that (#104). */
export const outputSettings = z.object({
	existing: withMeta(z.enum(["append", "update"]).default("append"), {
		title: "existing playlists",
		description: "Append adds the tracks a playlist doesn't hold yet. Update mirrors the source.",
		warning: "Update removes tracks from the Spotify playlist that aren't in the source.",
	}),
	visibility: withMeta(z.enum(["private", "public"]).default("private"), {
		title: "new playlists",
		description: "Who can see a playlist this creates. Playlists you already have keep theirs.",
	}),
});
export type OutputSettings = z.output<typeof outputSettings>;

const Created = z.object({ id: z.string() });
/** A write answers with a snapshot id, which nothing here needs. */
const Snapshot = z.unknown();

/** Everything one call of the output shares across its playlists. */
interface OutputCall {
	client: SpotifyClient;
	settings: OutputSettings;
	targets: Targets;
	log: Log;
}

/** A song and the Spotify track it is. */
interface Match {
	position: number;
	trackId: string;
}

type Outcome = DistributiveOmit<PlaylistResult, "playlist">;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/**
 * Writes each playlist to Spotify inside its own error boundary (spec #183, "Run"). It throws only
 * when Spotify can't be used at all: a refused token, or a rate limit past the run's allowance.
 */
export async function writePlaylists(
	client: SpotifyClient,
	settings: OutputSettings,
	playlists: Playlist[],
	log: Log,
	linksLocation: LinksLocation,
): Promise<OutputResult> {
	const targets = await Targets.load(client, linksLocation, log);
	const call: OutputCall = { client, settings, log, targets };
	const results: PlaylistResult[] = [];
	for (const [position, playlist] of playlists.entries()) {
		const outcome = await writeOne(call, playlist);
		results.push({ ...outcome, playlist: position } as PlaylistResult);
	}
	return { playlists: results };
}

async function writeOne(call: OutputCall, playlist: Playlist): Promise<Outcome> {
	const { client, log, targets } = call;
	if (playlist.songs.length === 0) {
		return { status: "skipped", code: "empty", message: `"${playlist.name}" has no songs` };
	}
	try {
		const target = await targets.resolve(playlist);
		if (target.kind === "ambiguous") {
			const message = `${target.count} of your Spotify playlists are called "${playlist.name}", so it was not written`;
			log.warn(message);
			return { status: "skipped", code: "ambiguous-playlist", message };
		}
		// Each track is written once, so "update" leaves the same playlist here as on Plex (#114).
		const matches: Match[] = [];
		const unmatched: number[] = [];
		const repeated: number[] = [];
		const seen = new Set<string>();
		for (const [position, song] of playlist.songs.entries()) {
			const trackId = await findTrack(client, song, log);
			if (trackId === undefined) unmatched.push(position);
			else if (seen.has(trackId)) repeated.push(position);
			else matches.push({ position, trackId });
			if (trackId !== undefined) seen.add(trackId);
		}
		if (matches.length === 0) {
			const message = `Nothing in "${playlist.name}" matched a track on Spotify, so it was not written`;
			log.warn(message);
			return { status: "skipped", code: "no-matches", message };
		}

		const playlistId = target.kind === "create" ? await create(call, playlist) : target.id;
		const add = (batch: Match[]) => () => addBatch(client, playlistId, batch);
		let verb: string;
		/** Each answers the positions of the songs Spotify refused. */
		let steps: (() => Promise<number[]>)[];
		if (target.kind === "create") {
			steps = batches(matches).map(add);
			verb = "Created";
		} else if (call.settings.existing === "append") {
			const held = await heldBy(client, playlistId);
			steps = batches(matches.filter((match) => !held.has(match.trackId))).map(add);
			verb = "Appended to";
		} else {
			const [first = [], ...rest] = batches(matches);
			// One request replaces everything, so a failure here leaves the playlist as it was.
			steps = [() => replace(client, playlistId, first), ...rest.map(add)];
			verb = "Updated";
		}
		const [first, ...rest] = steps;
		const refused = first ? await first() : [];
		// The write hasn't failed outright, so the link stands whatever the later requests do.
		await targets.link(playlist, playlistId);
		for (const step of rest) refused.push(...(await step()));

		// A link outlives a rename on either side, so the two names can differ.
		const name = target.kind === "create" ? playlist.name : target.name;
		const from = name === playlist.name ? "" : ` from "${playlist.name}"`;
		log.info(
			`${verb} the Spotify playlist "${name}"${from}: ${matches.length + repeated.length} of ${plural(playlist.songs.length, "song", "songs")} matched`,
		);
		if (repeated.length > 0) {
			log.warn(
				`"${playlist.name}" repeats ${plural(repeated.length, "song", "songs")}, and each track is written once, so the repeats were not written`,
			);
		}
		if (refused.length > 0) {
			log.warn(
				`Spotify refused ${plural(refused.length, "track", "tracks")} of "${playlist.name}", which it may no longer have`,
			);
		}
		return {
			status: "written",
			unmatched: [...unmatched, ...repeated, ...refused].sort((a, b) => a - b),
		};
	} catch (error) {
		if (error instanceof SpotifyError && error.code === "invalid-credentials") throw error;
		const reason = error instanceof Error ? error.message : String(error);
		log.error(`Could not write "${playlist.name}" to Spotify: ${reason}`);
		// Every later playlist would hit the same wall (decision 4).
		if (error instanceof SpotifyError && error.code === "rate-limited") throw error;
		return { status: "failed", code: "service-error", message: reason };
	}
}

const trackUri = (match: Match) => `spotify:track:${match.trackId}`;

function batches(matches: Match[]): Match[][] {
	const result: Match[][] = [];
	for (let start = 0; start < matches.length; start += batchSize) {
		result.push(matches.slice(start, start + batchSize));
	}
	return result;
}

/**
 * Creates the user's own playlist for `playlist`, holding nothing yet, and answers its id. It is
 * linked at once, so a failed add still leaves the new playlist known to the next run.
 */
async function create(call: OutputCall, playlist: Playlist): Promise<string> {
	const created = await call.client.post(Created, "/me/playlists", {
		name: playlist.name,
		public: call.settings.visibility === "public",
		...(playlist.description === undefined ? {} : { description: playlist.description }),
	});
	await call.targets.created(playlist, created.id);
	return created.id;
}

/** The ids of the tracks a playlist holds. */
async function heldBy(client: SpotifyClient, playlistId: string): Promise<Set<string>> {
	const entries = await client.all(`/playlists/${playlistId}/items`, {
		limit: pageSize,
		fields: "next,items(item(id))",
	});
	return new Set(entries.flatMap((raw) => Entry.safeParse(raw).data?.item?.id ?? []));
}

const isBadRequest = (error: unknown) => error instanceof SpotifyError && error.status === 400;

/**
 * Replaces what the playlist holds with `batch`, and answers the positions of the songs Spotify
 * refused. A 400 is read as an add's is: the replace is retried with one track at a time until
 * Spotify takes one, and the rest are added after it, so the playlist is never left empty. When
 * Spotify takes none, the playlist is as it was and the 400 stands.
 */
async function replace(
	client: SpotifyClient,
	playlistId: string,
	batch: Match[],
): Promise<number[]> {
	const put = (matches: Match[]) =>
		client.put(Snapshot, `/playlists/${playlistId}/items`, { uris: matches.map(trackUri) });
	let refusal: unknown;
	try {
		await put(batch);
		return [];
	} catch (error) {
		if (!isBadRequest(error)) throw error;
		refusal = error;
	}
	const refused: number[] = [];
	for (const [index, match] of batch.entries()) {
		try {
			await put([match]);
		} catch (error) {
			if (!isBadRequest(error)) throw error;
			refused.push(match.position);
			continue;
		}
		const rest = batch.slice(index + 1);
		return rest.length === 0
			? refused
			: [...refused, ...(await addBatch(client, playlistId, rest))];
	}
	throw refusal;
}

/**
 * Adds `batch` at the end of the playlist, and answers the positions of the songs Spotify refused.
 * One track Spotify no longer knows fails its whole batch with a 400, so that batch is retried a
 * track at a time to find it (spec #183, decision 6).
 */
async function addBatch(
	client: SpotifyClient,
	playlistId: string,
	batch: Match[],
): Promise<number[]> {
	const add = (matches: Match[]) =>
		client.post(Snapshot, `/playlists/${playlistId}/items`, { uris: matches.map(trackUri) });
	try {
		await add(batch);
		return [];
	} catch (error) {
		if (!isBadRequest(error)) throw error;
	}
	const refused: number[] = [];
	for (const match of batch) {
		try {
			await add([match]);
		} catch (error) {
			if (!isBadRequest(error)) throw error;
			refused.push(match.position);
		}
	}
	return refused;
}

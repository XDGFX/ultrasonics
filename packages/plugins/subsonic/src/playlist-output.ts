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
import { maxLibrarySongs, SongLibrary } from "./song-library.ts";
import { SubsonicClient, SubsonicError, type SubsonicGrant } from "./subsonic-client.ts";

/**
 * Song ids per write request. A form `POST` has no URL to outgrow, and Navidrome takes 50,000 a
 * request; in a `GET` they travel in the URL, where 100 is about 4 kB.
 */
export const batchSizes = { formPost: 10_000, get: 100 };

/** The output's instance settings. There is no match threshold: the matcher owns that (#104). */
export const outputSettings = withMeta(
	z.object({
		existing: withMeta(z.enum(["append", "update"]).default("append"), {
			title: "existing playlists",
			description: "Append adds the tracks a playlist doesn't hold yet. Update mirrors the source.",
			warning: "Update removes tracks from the server's playlist that aren't in the source.",
		}),
	}),
	{
		description: `Each run reads the server's whole library to match songs against, so it writes to a library of at most ${maxLibrarySongs.toLocaleString("en-GB")} songs. A larger one is refused before anything is read or written.`,
	},
);
export type OutputSettings = z.output<typeof outputSettings>;

/** Everything one call of the output shares across its playlists. */
interface OutputCall {
	client: SubsonicClient;
	settings: OutputSettings;
	targets: Targets;
	library: SongLibrary;
	log: Log;
}

type Outcome = DistributiveOmit<PlaylistResult, "playlist">;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

const skippedAsEmpty = (playlist: Playlist): Outcome => ({
	status: "skipped",
	code: "empty",
	message: `"${playlist.name}" has no songs`,
});

/**
 * Writes each playlist to the server inside its own error boundary (spec #256, "Run, per output
 * call"). It throws only when the server can't be written to at all: no OpenSubsonic, a refused
 * credential, or a library that can't be read.
 */
export async function writePlaylists(
	grant: SubsonicGrant,
	settings: OutputSettings,
	playlists: Playlist[],
	log: Log,
	linksLocation: LinksLocation,
): Promise<OutputResult> {
	const client = await SubsonicClient.connect(grant, log);
	if (!client.openSubsonic) {
		// Only an OpenSubsonic server promises the whole-library read (spec #256, decision 8).
		throw new SubsonicError(
			"misconfigured",
			`The Subsonic server at ${new URL(grant.serverUrl).origin} isn't an OpenSubsonic server, which writing playlists needs. Navidrome and Gonic are.`,
		);
	}
	// With nothing to write, nothing more is asked of the server.
	const hasSongs = playlists.some((playlist) => playlist.songs.length > 0);
	const call: OutputCall | undefined = hasSongs
		? {
				client,
				settings,
				log,
				targets: await Targets.load(client, linksLocation, log),
				library: await SongLibrary.read(client, log),
			}
		: undefined;
	const results: PlaylistResult[] = [];
	for (const [position, playlist] of playlists.entries()) {
		const outcome =
			call === undefined || playlist.songs.length === 0
				? skippedAsEmpty(playlist)
				: await writeOne(call, playlist);
		results.push({ ...outcome, playlist: position } as PlaylistResult);
	}
	return { playlists: results };
}

async function writeOne(call: OutputCall, playlist: Playlist): Promise<Outcome> {
	const { client, library, log, targets } = call;
	try {
		// Each track is written once, so "update" leaves the same playlist here as on every output (#183).
		const matches = new Map<string, number>();
		const unmatched: number[] = [];
		const repeated: number[] = [];
		for (const [position, song] of playlist.songs.entries()) {
			const songId = library.songIdOf(song);
			if (songId === undefined) unmatched.push(position);
			else if (matches.has(songId)) repeated.push(position);
			else matches.set(songId, position);
		}
		if (matches.size === 0) {
			const message = `Nothing in "${playlist.name}" matched a song in the Subsonic library, so it was not written`;
			log.warn(message);
			return { status: "skipped", code: "no-matches", message };
		}
		const target = await targets.resolve(playlist);
		if (target.kind === "ambiguous") {
			const message = `${target.count} of your Subsonic playlists are called "${playlist.name}", so it was not written`;
			log.warn(message);
			return { status: "skipped", code: "ambiguous-playlist", message };
		}

		const songIds = [...matches.keys()];
		let kept: Set<string>;
		let verb: string;
		if (target.kind === "create") {
			kept = await create(call, playlist, songIds);
			verb = "Created";
		} else if (call.settings.existing === "append") {
			kept = await append(client, target.id, songIds);
			verb = "Appended to";
		} else {
			kept = await update(client, target.id, songIds);
			verb = "Updated";
		}

		// A write can say more than it did, so what the server kept is the result (decision 19).
		const dropped = songIds.flatMap((songId) =>
			kept.has(songId) ? [] : (matches.get(songId) ?? []),
		);
		// A link outlives a rename on either side, so the two names can differ.
		const name = target.kind === "create" ? playlist.name : target.name;
		const from = name === playlist.name ? "" : ` from "${playlist.name}"`;
		log.info(
			`${verb} the Subsonic playlist "${name}"${from}: ${matches.size + repeated.length} of ${plural(playlist.songs.length, "song", "songs")} matched, ${matches.size - dropped.length} written`,
		);
		if (repeated.length > 0) {
			log.warn(
				`"${playlist.name}" repeats ${plural(repeated.length, "song", "songs")}, and each track is written once, so the repeats were not written`,
			);
		}
		if (dropped.length > 0) {
			log.warn(
				`The Subsonic server did not keep ${plural(dropped.length, "matched song", "matched songs")} of "${playlist.name}"`,
			);
		}
		return {
			status: "written",
			unmatched: [...unmatched, ...repeated, ...dropped].sort((a, b) => a - b),
		};
	} catch (error) {
		// The credential is gone for every playlist after this one too.
		if (error instanceof SubsonicError && error.code === "invalid-credentials") throw error;
		const reason = error instanceof Error ? error.message : String(error);
		log.error(`Could not write "${playlist.name}" to the Subsonic server: ${reason}`);
		return { status: "failed", code: "service-error", message: reason };
	}
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

function batches(client: SubsonicClient, songIds: string[]): string[][] {
	const size = client.formPost ? batchSizes.formPost : batchSizes.get;
	const result: string[][] = [];
	for (let start = 0; start < songIds.length; start += size) {
		result.push(songIds.slice(start, start + size));
	}
	return result;
}

/** The ids of the songs a playlist holds. */
async function heldBy(client: SubsonicClient, playlistId: string): Promise<Set<string>> {
	return new Set((await client.playlistEntries(playlistId)).map((entry) => entry.id));
}

/**
 * Creates the playlist from `songIds` and answers what it then holds. It is linked before anything
 * more is sent, so a failed later request still leaves the new playlist known to the next run.
 * The description is set only here, so one the user edits on the server survives.
 */
async function create(
	call: OutputCall,
	playlist: Playlist,
	songIds: string[],
): Promise<Set<string>> {
	const { client } = call;
	const [first = [], ...rest] = batches(client, songIds);
	const playlistId = await client.createPlaylist(playlist.name, first);
	await call.targets.created(playlist, playlistId);
	for (const batch of rest) await client.addToPlaylist(playlistId, batch);
	const { description } = playlist;
	if (description?.trim()) await client.setPlaylistComment(playlistId, description);
	return heldBy(client, playlistId);
}

/** Adds the songs the playlist doesn't hold, in order, at its end, and answers what it then holds. */
async function append(
	client: SubsonicClient,
	playlistId: string,
	songIds: string[],
): Promise<Set<string>> {
	const before = await heldBy(client, playlistId);
	const missing = songIds.filter((songId) => !before.has(songId));
	// Nothing was written, so what was read is still what the playlist holds.
	if (missing.length === 0) return before;
	for (const batch of batches(client, missing)) await client.addToPlaylist(playlistId, batch);
	return heldBy(client, playlistId);
}

/**
 * Replaces what the playlist holds with `songIds`, and answers what it then holds. The first
 * request replaces everything, so a failure there leaves the playlist as it was, and a failure
 * later leaves a prefix. `songIds` is never empty: a playlist with no matches is skipped before
 * this (decision 17).
 */
async function update(
	client: SubsonicClient,
	playlistId: string,
	songIds: string[],
): Promise<Set<string>> {
	const [first = [], ...rest] = batches(client, songIds);
	await client.replacePlaylistSongs(playlistId, first);
	for (const batch of rest) await client.addToPlaylist(playlistId, batch);
	return heldBy(client, playlistId);
}

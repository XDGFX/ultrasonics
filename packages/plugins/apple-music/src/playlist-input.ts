import type { Log, PlaylistInput } from "@ultrasonics/plugin-sdk";
import { AppleMusicError, layoutError, layoutFault } from "./apple-music-error.ts";
import { type InputSettings, listEntries } from "./input-settings.ts";
import { fetchPlaylistPage, type PageRequestOptions } from "./page-request.ts";
import { type PlaylistLink, parsePlaylistLink } from "./playlist-link.ts";
import { readPlaylistPage } from "./playlist-page.ts";
import { songOf } from "./track.ts";

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * Reads the linked playlists, one at a time, in the order given, each once (spec #269, "Fetching
 * the page"). Never in parallel: one request per playlist per run is the condition the reading was
 * accepted on (decision 3).
 */
export async function readPlaylists(
	options: PageRequestOptions,
	settings: InputSettings,
	log: Log,
): Promise<{ playlists: PlaylistInput[] }> {
	// A second link to a playlist is dropped whatever its storefront: the id is the playlist.
	const links = new Map<string, PlaylistLink>();
	for (const entry of listEntries(settings.playlists)) {
		const link = parsePlaylistLink(entry);
		if (link && !links.has(link.id)) links.set(link.id, link);
	}
	const playlists: PlaylistInput[] = [];
	for (const link of links.values()) {
		try {
			const playlist = await readPlaylist(link, options, log);
			if (playlist) playlists.push(playlist);
		} catch (error) {
			if (!(error instanceof AppleMusicError && error.code === "unavailable")) throw error;
			log.warn(
				`Skipped the playlist ${link.id}: Apple Music has no shared playlist at that link. It was deleted, is no longer shared, or isn't offered in the "${link.storefront}" storefront.`,
			);
		}
	}
	return { playlists };
}

/** One playlist, or `undefined` for an empty one: an output could empty its target with it. */
async function readPlaylist(
	link: PlaylistLink,
	options: PageRequestOptions,
	log: Log,
): Promise<PlaylistInput | undefined> {
	const page = readPlaylistPage(await fetchPlaylistPage(link, options), link.id);
	const { name, description } = page;
	const songs = page.tracks.flatMap((raw) => songOf(raw) ?? []);
	if (songs.length === 0) {
		if (!(page.countsNoSongs && page.tracks.length === 0)) {
			throw layoutError(link.id, layoutFault.songs);
		}
		log.warn(`Skipped "${name}": Apple Music's page lists no songs for it.`);
		return undefined;
	}
	const untitled = page.tracks.length - songs.length;
	if (untitled > 0) {
		log.warn(`In "${name}", skipped ${plural(untitled, "song", "songs")} without a title`);
	}
	log.info(`Read "${name}": ${plural(songs.length, "song", "songs")}`);
	if (page.cutOff) {
		log.warn(
			`"${name}" is longer than Apple Music's page shows. Only its first ${plural(songs.length, "song was", "songs were")} read.`,
		);
	}
	return {
		name,
		...(description === undefined ? {} : { description }),
		id: { "apple-music": link.id },
		songs,
	};
}

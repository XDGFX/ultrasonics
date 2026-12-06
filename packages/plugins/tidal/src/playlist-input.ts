import {
	type Log,
	nameFilter,
	type PlaylistInput,
	type SongDictInput,
	type SongInput,
} from "@ultrasonics/plugin-sdk";
import { z } from "zod";
import { accountCountry, ownedAndCollaborative, PlaylistResource } from "./account.ts";
import { type InputSettings, listEntries, playlistIdOf } from "./input-settings.ts";
import { type Pages, type TidalClient, TidalError } from "./tidal-client.ts";
import { includedIndex, mapTrack, TrackResource } from "./track.ts";

/** The type qualifier resolves artists and albums only for items that are tracks. */
const playlistItemsInclude = "items.tracks:artists,items.tracks:albums";

const PlaylistDocument = z.object({ data: PlaylistResource });
const Identifier = z.object({ id: z.string(), type: z.string() });

/** A playlist the user can't open: someone else's private one, or a deleted one. */
const unreadable = (error: unknown): error is TidalError =>
	error instanceof TidalError && (error.status === 403 || error.status === 404);

/** Reads what the settings name, as playlists in Tidal's order (spec #265, "Reading"). */
export async function readPlaylists(
	client: TidalClient,
	settings: InputSettings,
	log: Log,
): Promise<SongDictInput> {
	const country = await accountCountry(client);
	switch (settings.source) {
		case "all":
			return { playlists: await readAll(client, country, settings.exclude ?? "", log) };
		case "chosen":
			return { playlists: await readChosen(client, country, settings.playlists, log) };
		case "favourites":
			return { playlists: [await readFavourites(client, settings.name, log)] };
	}
}

async function readAll(
	client: TidalClient,
	country: string,
	exclude: string,
	log: Log,
): Promise<PlaylistInput[]> {
	const isExcluded = nameFilter(exclude);
	const playlists: PlaylistInput[] = [];
	for (const details of await ownedAndCollaborative(client, country)) {
		if (isExcluded(details.attributes.name.trim())) continue;
		const playlist = await readPlaylist(client, country, details, log);
		if (playlist) playlists.push(playlist);
	}
	return playlists;
}

async function readChosen(
	client: TidalClient,
	country: string,
	value: string,
	log: Log,
): Promise<PlaylistInput[]> {
	const ids = [...new Set(listEntries(value).flatMap((entry) => playlistIdOf(entry) ?? []))];
	const playlists: PlaylistInput[] = [];
	for (const id of ids) {
		let details: PlaylistResource;
		try {
			details = (
				await client.get(PlaylistDocument, `/playlists/${encodeURIComponent(id)}`, {
					countryCode: country,
				})
			).data;
		} catch (error) {
			if (!unreadable(error)) throw error;
			log.warn(`Skipped the playlist ${id}: Tidal answered HTTP ${error.status}`);
			continue;
		}
		const playlist = await readPlaylist(client, country, details, log);
		if (playlist) playlists.push(playlist);
	}
	return playlists;
}

async function readFavourites(client: TidalClient, name: string, log: Log): Promise<PlaylistInput> {
	const pages = await client.all("/userCollectionTracks/me/relationships/items", {
		sort: "-addedAt",
		include: "items.artists,items.albums",
	});
	return playlistOf({ name }, pages, log);
}

/** One playlist's items, or `undefined` when they can't be read, which is warned about. */
async function readPlaylist(
	client: TidalClient,
	country: string,
	details: PlaylistResource,
	log: Log,
): Promise<PlaylistInput | undefined> {
	const { name } = details.attributes;
	let pages: Pages;
	try {
		pages = await client.all(`/playlists/${encodeURIComponent(details.id)}/relationships/items`, {
			countryCode: country,
			include: playlistItemsInclude,
		});
	} catch (error) {
		if (!unreadable(error)) throw error;
		log.warn(`Skipped the playlist "${name}": Tidal answered HTTP ${error.status}`);
		return undefined;
	}
	const description = details.attributes.description?.trim();
	return playlistOf(
		{ name, ...(description ? { description } : {}), id: { tidal: details.id } },
		pages,
		log,
	);
}

/** What one playlist's odd items came to, for its single summary warning. */
interface Tally {
	videos: number;
	unavailable: number;
	untitled: number;
}

/** A playlist from its pages of items, logging what it read and its one summary of odd items. */
function playlistOf(playlist: Omit<PlaylistInput, "songs">, pages: Pages, log: Log): PlaylistInput {
	const index = includedIndex(pages.included);
	const tally: Tally = { videos: 0, unavailable: 0, untitled: 0 };
	const songs = pages.data.flatMap((raw): SongInput[] => {
		const item = Identifier.safeParse(raw).data;
		if (item?.type === "videos") {
			tally.videos += 1;
			return [];
		}
		const track =
			item?.type === "tracks"
				? TrackResource.safeParse(index.get(`tracks:${item.id}`)).data
				: undefined;
		if (!track) {
			tally.unavailable += 1;
			return [];
		}
		const song = mapTrack(track, index);
		if (!song) tally.untitled += 1;
		return song ? [song] : [];
	});
	const warning = tallyWarning(playlist.name, tally);
	if (warning) log.warn(warning);
	log.info(`Read "${playlist.name}": ${plural(songs.length, "song", "songs")}`);
	return { ...playlist, songs };
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

function tallyWarning(playlist: string, tally: Tally): string | undefined {
	const skipped = tally.videos + tally.unavailable + tally.untitled;
	if (skipped === 0) return undefined;
	const parts = [
		tally.videos && plural(tally.videos, "video", "videos"),
		tally.unavailable && `${tally.unavailable} unavailable`,
		tally.untitled && `${tally.untitled} without a title`,
	].filter(Boolean);
	return `In "${playlist}", skipped ${plural(skipped, "item", "items")} (${parts.join(", ")})`;
}

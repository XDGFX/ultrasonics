import {
	type Log,
	nameFilter,
	type PlaylistInput,
	type SongDictInput,
} from "@ultrasonics/plugin-sdk";
import { z } from "zod";
import {
	type InputSettings,
	keepEveryVideo,
	listEntries,
	playlistIdOf,
	videoChoices,
} from "./input-settings.ts";
import { isMusic, songOfVideo, Video } from "./video-song.ts";
import { maxResults, type YouTubeClient, YouTubeError } from "./youtube-client.ts";

/** A `playlists` resource, as `playlists.list?part=snippet` gives it. */
const PlaylistResource = z.object({
	id: z.string(),
	snippet: z.object({ title: z.string().nullish(), description: z.string().nullish() }).nullish(),
});
type PlaylistResource = z.output<typeof PlaylistResource>;

/** A `playlistItems` resource: only the video it holds and when it was added are read. */
const PlaylistItem = z.object({
	snippet: z.object({ publishedAt: z.string().nullish() }).nullish(),
	contentDetails: z.object({ videoId: z.string().nullish() }).nullish(),
});

/** The channel's related playlists, as `channels.list?part=contentDetails` gives them. */
const Channels = z.object({
	items: z
		.array(
			z.object({
				contentDetails: z
					.object({ relatedPlaylists: z.object({ likes: z.string().nullish() }).nullish() })
					.nullish(),
			}),
		)
		.nullish(),
});

/** One run's reading: the client, which videos to keep, and where to say what happened. */
interface Reading {
	client: YouTubeClient;
	videos: InputSettings["videos"];
	log: Log;
}

/** Reads what the settings name, as playlists in YouTube's order (spec #259, "Reading"). */
export async function readPlaylists(
	client: YouTubeClient,
	settings: InputSettings,
	log: Log,
): Promise<SongDictInput> {
	const reading: Reading = { client, videos: settings.videos, log };
	switch (settings.source) {
		case "chosen":
			return { playlists: await readChosen(reading, settings.playlists) };
		case "all":
			return { playlists: await readAll(reading, settings.exclude ?? "") };
		case "liked":
			return { playlists: await readLiked(reading, settings.name) };
	}
}

/** Every playlist `playlists.list` gives with `mine=true`, which is those the user owns. */
async function readAll(reading: Reading, exclude: string): Promise<PlaylistInput[]> {
	const isExcluded = nameFilter(exclude);
	const listed = await reading.client.all("/playlists", { part: "snippet", mine: "true" });
	const playlists: PlaylistInput[] = [];
	for (const raw of listed) {
		const parsed = PlaylistResource.safeParse(raw);
		if (!parsed.success || isExcluded(nameOf(parsed.data))) continue;
		const playlist = await readPlaylist(reading, parsed.data);
		if (playlist) playlists.push(playlist);
	}
	return playlists;
}

const nameOf = (details: PlaylistResource) => details.snippet?.title?.trim() || details.id;

/** `items` in groups of `size`, in order. */
function chunks<T>(items: readonly T[], size: number): T[][] {
	const groups: T[][] = [];
	for (let at = 0; at < items.length; at += size) groups.push(items.slice(at, at + size));
	return groups;
}

async function readChosen(reading: Reading, value: string): Promise<PlaylistInput[]> {
	const ids = [...new Set(listEntries(value).flatMap((entry) => playlistIdOf(entry) ?? []))];
	const found = new Map<string, PlaylistResource>();
	for (const group of chunks(ids, maxResults)) {
		const listed = await reading.client.all("/playlists", { part: "snippet", id: group.join(",") });
		for (const raw of listed) {
			const parsed = PlaylistResource.safeParse(raw);
			if (parsed.success) found.set(parsed.data.id, parsed.data);
		}
	}
	const playlists: PlaylistInput[] = [];
	for (const id of ids) {
		const details = found.get(id);
		if (!details) {
			reading.log.warn(
				`Skipped the playlist ${id}: YouTube didn't return it (it's private, or doesn't exist)`,
			);
			continue;
		}
		const playlist = await readPlaylist(reading, details);
		if (playlist) playlists.push(playlist);
	}
	return playlists;
}

/** One playlist, or `undefined` when its items can't be read, which is warned about. */
async function readPlaylist(
	reading: Reading,
	details: PlaylistResource,
): Promise<PlaylistInput | undefined> {
	const name = nameOf(details);
	const items = await readableItems(reading, details.id, name);
	if (!items) return undefined;
	const description = details.snippet?.description?.trim();
	return {
		name,
		...(description ? { description } : {}),
		id: { youtube: details.id },
		songs: await songsOf(
			reading,
			name,
			items.map((item) => item.videoId),
		),
	};
}

/**
 * A playlist's items, or `undefined` with a warning naming it when YouTube answers `404`, or `403`
 * for any reason but quota or a rate limit, which fail the run instead.
 */
async function readableItems(
	reading: Reading,
	playlistId: string,
	name: string,
): Promise<Item[] | undefined> {
	try {
		return await itemsOf(reading, playlistId);
	} catch (error) {
		if (
			!(error instanceof YouTubeError) ||
			error.code !== "service-error" ||
			(error.status !== 403 && error.status !== 404)
		) {
			throw error;
		}
		reading.log.warn(
			`Skipped the playlist "${name}": YouTube answered HTTP ${error.status} (${error.reason ?? "no reason given"})`,
		);
		return undefined;
	}
}

/**
 * The Liked videos playlist the channel names (`LL`, documented for the channel's owner), newest
 * liked first. It carries no `id`, so no output takes it for a playlist to write back into.
 */
async function readLiked(reading: Reading, name: string): Promise<PlaylistInput[]> {
	const channels = await reading.client.get(Channels, "/channels", {
		part: "contentDetails",
		mine: "true",
	});
	const likes = channels.items?.[0]?.contentDetails?.relatedPlaylists?.likes?.trim();
	if (!likes) {
		reading.log.warn(
			"Read no liked videos: YouTube named no Liked videos playlist for this account",
		);
		return [];
	}
	const items = await readableItems(reading, likes, name);
	if (!items) return [];
	// Two items without a date compare as NaN, which `sort` must not see.
	items.sort((a, b) => Math.sign(b.addedAt - a.addedAt) || 0);
	return [
		{
			name,
			songs: await songsOf(
				reading,
				name,
				items.map((item) => item.videoId),
			),
		},
	];
}

/** A playlist item as read: the video it holds, if any, and when it was added. */
interface Item {
	videoId: string | undefined;
	addedAt: number;
}

/** A playlist's items in YouTube's order. */
async function itemsOf(reading: Reading, playlistId: string): Promise<Item[]> {
	const items = await reading.client.all("/playlistItems", {
		part: "snippet,contentDetails",
		playlistId,
	});
	return items.map((raw) => {
		const item = PlaylistItem.safeParse(raw).data;
		const addedAt = Date.parse(item?.snippet?.publishedAt ?? "");
		return {
			videoId: item?.contentDetails?.videoId ?? undefined,
			addedAt: Number.isNaN(addedAt) ? Number.NEGATIVE_INFINITY : addedAt,
		};
	});
}

/**
 * The songs `videoIds` make, in order, leaving out what can't or shouldn't be one, with one warning
 * saying what was left out and one line saying how many were read (spec #259, "Odd items").
 */
async function songsOf(
	reading: Reading,
	playlist: string,
	videoIds: readonly (string | undefined)[],
): Promise<PlaylistInput["songs"]> {
	const videos = await videosById(
		reading.client,
		videoIds.flatMap((id) => id ?? []),
	);
	const left = { unavailable: 0, notMusic: 0, untitled: 0 };
	const songs = videoIds.flatMap((id) => {
		const video = id === undefined ? undefined : videos.get(id);
		if (!video) {
			left.unavailable += 1;
			return [];
		}
		if (reading.videos === videoChoices.music && !isMusic(video)) {
			left.notMusic += 1;
			return [];
		}
		const song = songOfVideo(video);
		if (!song) left.untitled += 1;
		return song ?? [];
	});
	const total = left.unavailable + left.notMusic + left.untitled;
	if (total > 0) {
		const reasons = [
			left.unavailable && `${left.unavailable} deleted or private`,
			left.notMusic && `${left.notMusic} not music`,
			left.untitled && `${left.untitled} without a title`,
		].filter(Boolean);
		const keep = left.notMusic > 0 ? ` ${keepEveryVideo}` : "";
		reading.log.warn(
			`In "${playlist}", left out ${plural(total, "video", "videos")} (${reasons.join(", ")}).${keep}`,
		);
	}
	reading.log.info(`Read "${playlist}": ${plural(songs.length, "song", "songs")}`);
	return songs;
}

/** `count` and the noun for it, as a log line says it. */
export const plural = (count: number, one: string, many: string) =>
	`${count} ${count === 1 ? one : many}`;

/** The videos `ids` name that YouTube returns, fetched `maxResults` distinct ids at a time. */
async function videosById(
	client: YouTubeClient,
	ids: readonly string[],
): Promise<Map<string, Video>> {
	const videos = new Map<string, Video>();
	for (const group of chunks([...new Set(ids)], maxResults)) {
		const answer = await client.get(
			z.object({ items: z.array(z.unknown()).nullish() }),
			"/videos",
			{ part: "snippet,contentDetails", id: group.join(",") },
		);
		for (const raw of answer.items ?? []) {
			const parsed = Video.safeParse(raw);
			if (parsed.success) videos.set(parsed.data.id, parsed.data);
		}
	}
	return videos;
}

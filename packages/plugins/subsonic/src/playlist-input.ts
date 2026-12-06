import {
	type Log,
	nameFilter,
	type PlaylistInput,
	type SongDictInput,
	type SongInput,
	withMeta,
} from "@ultrasonics/plugin-sdk";
import { z } from "zod";
import { toSong } from "./song.ts";
import {
	type Child,
	SubsonicClient,
	SubsonicError,
	type SubsonicGrant,
	type SubsonicPlaylist,
} from "./subsonic-client.ts";

/** The shared name filter's help (#177), kept to plain text: the settings form renders no Markdown. */
const patternHelp =
	"Comma-separated names. * matches anything, ? one character. Case doesn't matter.";

const all = withMeta(
	z.object({
		source: z.literal("all"),
		exclude: withMeta(z.string().optional(), {
			title: "leave out",
			description: patternHelp,
			placeholder: "Recently Added, Radio*",
		}),
	}),
	{
		title: "all my playlists",
		description:
			"Every playlist the server lists for you: smart playlists and other users' public ones included.",
	},
);

const chosen = withMeta(
	z.object({
		source: z.literal("chosen"),
		playlists: withMeta(
			z
				.string()
				.trim()
				.refine((value) => entries(value).length > 0, "Name at least one playlist"),
			{ title: "playlists", description: patternHelp, placeholder: "Gym*, Road trip" },
		),
	}),
	{
		title: "playlists i choose",
		description: "The playlists these names match, in the order you list them.",
	},
);

/**
 * What the `inputs` component reads (spec #256, "Instance settings"): the Plex input's shape, so
 * the two read alike. `all` comes first because a new slot takes the first variant's defaults, and
 * only `all` is valid before anything is typed.
 */
export const inputSettings = z.discriminatedUnion("source", [all, chosen]);
export type InputSettings = z.output<typeof inputSettings>;

/** A comma-separated list's patterns, trimmed, blanks dropped, as `nameFilter` splits them. */
function entries(value: string): string[] {
	return value
		.split(",")
		.map((entry) => entry.trim())
		.filter((entry) => entry !== "");
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** Reads the playlists the settings pick, in the order they pick them (spec #256, "Reading"). */
export async function readPlaylists(
	grant: SubsonicGrant,
	settings: InputSettings,
	log: Log,
): Promise<SongDictInput> {
	const client = await SubsonicClient.connect(grant, log);
	// Whatever the server lists is read, smart playlists included (spec #256, decision 11).
	const listed = await client.playlists();
	// Names are filtered before any playlist is read (#15).
	const picked =
		settings.source === "all"
			? excluding(listed, settings.exclude ?? "")
			: choosing(listed, settings.playlists, log);
	const playlists: PlaylistInput[] = [];
	for (const playlist of picked) {
		const read = await readPlaylist(client, playlist, log);
		if (read) playlists.push(read);
	}
	return { playlists };
}

function excluding(listed: SubsonicPlaylist[], exclude: string): SubsonicPlaylist[] {
	const isExcluded = nameFilter(exclude);
	return listed.filter((playlist) => !isExcluded(playlist.name));
}

/** Each pattern's matches in server order, patterns in the user's order, each playlist once. */
function choosing(listed: SubsonicPlaylist[], value: string, log: Log): SubsonicPlaylist[] {
	const picked = new Map<string, SubsonicPlaylist>();
	for (const pattern of entries(value)) {
		const matching = nameFilter(pattern);
		const matches = listed.filter((playlist) => matching(playlist.name));
		if (matches.length === 0) {
			log.warn(`No Subsonic playlist matches "${pattern}"`);
			continue;
		}
		if (matches.length > 1 && !/[*?]/.test(pattern)) {
			log.warn(`${matches.length} Subsonic playlists are called "${pattern}", so each is read`);
		}
		for (const playlist of matches) picked.set(playlist.id, playlist);
	}
	return [...picked.values()];
}

/** One playlist's songs, or `undefined` when it was deleted since the list, which is warned about. */
async function readPlaylist(
	client: SubsonicClient,
	playlist: SubsonicPlaylist,
	log: Log,
): Promise<PlaylistInput | undefined> {
	let children: Child[];
	try {
		children = await client.playlistEntries(playlist.id);
	} catch (error) {
		if (!(error instanceof SubsonicError && error.subsonicCode === 70)) throw error;
		log.warn(`Skipped the Subsonic playlist "${playlist.name}": it was deleted while being read`);
		return undefined;
	}
	const songs: SongInput[] = [];
	let notSongs = 0;
	let untitled = 0;
	for (const entry of children) {
		const song = toSong(entry, client.idSpace);
		if (song !== undefined) songs.push(song);
		else if (entry.isDir === true) notSongs++;
		else untitled++;
	}
	const skipped = notSongs + untitled;
	if (skipped > 0) {
		const reasons = [
			notSongs && `${notSongs} not a song`,
			untitled && `${untitled} without a title`,
		].filter(Boolean);
		log.warn(
			`In "${playlist.name}", skipped ${plural(skipped, "entry", "entries")} (${reasons.join(", ")})`,
		);
	}
	log.info(
		`Read "${playlist.name}": ${plural(songs.length, "song", "songs")}${skipped > 0 ? `, ${skipped} skipped` : ""}`,
	);
	const description = playlist.comment?.trim();
	return {
		name: playlist.name,
		...(description ? { description } : {}),
		id: { [client.idSpace]: playlist.id },
		songs,
	};
}

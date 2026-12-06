import { normaliseDate, type SongInput } from "@ultrasonics/plugin-sdk";
import { z } from "zod";

/** A `videos` resource as `videos.list?part=snippet,contentDetails` gives it; any field may be missing. */
export const Video = z.object({
	id: z.string(),
	snippet: z
		.object({
			title: z.string().nullish(),
			description: z.string().nullish(),
			channelTitle: z.string().nullish(),
			categoryId: z.string().nullish(),
			liveBroadcastContent: z.string().nullish(),
		})
		.nullish(),
	contentDetails: z.object({ duration: z.string().nullish() }).nullish(),
});
export type Video = z.output<typeof Video>;

const topicSuffix = " - Topic";

const blankToAbsent = (value: string | null | undefined) => {
	const trimmed = value?.trim();
	return trimmed ? trimmed : undefined;
};

/** A YouTube Music song: an auto-generated art track, on its artist's `<Artist> - Topic` channel. */
export function isArtTrack(video: Video): boolean {
	return (video.snippet?.channelTitle ?? "").endsWith(topicSuffix);
}

/** YouTube's category for Music, long-standing though no current page lists it. */
const musicCategory = "10";

/** Music, as the input keeps it by default: an art track, or a video filed under Music. */
export function isMusic(video: Video): boolean {
	return isArtTrack(video) || video.snippet?.categoryId === musicCategory;
}

/**
 * One video as a song, or `undefined` when it has no title to carry (spec #259, "Mapping a video to
 * a `Song`"). Blank optional values are left out, never sent empty (ADR-0023).
 */
export function songOfVideo(video: Video): SongInput | undefined {
	return isArtTrack(video) ? artTrackSong(video) : titledSong(video);
}

/**
 * A search result as a song for the matcher, carrying its length whatever kind of video it is: one
 * of 25 candidates, a long music video is refused so that the art track wins (spec #262, decision 7).
 */
export function candidateOfVideo(video: Video): SongInput | undefined {
	const song = songOfVideo(video);
	if (song === undefined || song.durationMs !== undefined) return song;
	const durationMs = durationMsOf(video);
	return durationMs === undefined ? song : { ...song, durationMs };
}

/** The words a bracketed decoration may be made of, and still be removed from a title. */
const decorationWords = new Set([
	"official",
	"music",
	"video",
	"audio",
	"lyric",
	"lyrics",
	"visualiser",
	"visualizer",
	"hd",
	"hq",
	"4k",
	"mv",
]);

/** A hyphen, en dash or em dash with a space on both sides. */
const separator = /\s[-–—]\s/;

/**
 * Any other video: decorations such as `(Official Video)` removed, then split on the first spaced
 * dash into artist and title, swapped when the title side is the channel's own name. Every other
 * bracket stays: `(Live at Wembley)` and `(feat. X)` are the matcher's to read.
 */
function titledSong(video: Video): SongInput | undefined {
	const cleaned = withoutDecorations(video.snippet?.title ?? "");
	if (cleaned === "") return undefined;
	const channel = (video.snippet?.channelTitle ?? "").trim();
	const at = separator.exec(cleaned);
	let artist = at ? cleaned.slice(0, at.index).trim() : "";
	let title = at ? cleaned.slice(at.index + at[0].length).trim() : "";
	if (artist === "" || title === "") {
		title = cleaned;
		artist = channel.replace(/VEVO$/, "").trim();
	} else if (
		title.toLowerCase() === channel.toLowerCase() &&
		artist.toLowerCase() !== channel.toLowerCase()
	) {
		[artist, title] = [title, artist];
	}
	return { title, artists: artist ? [artist] : [], id: { youtube: video.id } };
}

function withoutDecorations(title: string): string {
	return title
		.replace(/\(([^()]*)\)|\[([^[\]]*)\]/g, (whole, round?: string, square?: string) => {
			const words = (round ?? square ?? "").trim().toLowerCase().split(/\s+/);
			return words.every((word) => decorationWords.has(word)) ? " " : whole;
		})
		.replace(/\s+/g, " ")
		.trim();
}

function artTrackSong(video: Video): SongInput | undefined {
	const title = blankToAbsent(video.snippet?.title);
	if (title === undefined) return undefined;
	const channel = (video.snippet?.channelTitle ?? "").slice(0, -topicSuffix.length).trim();
	const described = describedRelease(video.snippet?.description ?? "");
	const song: SongInput = {
		title,
		artists: described.artists ?? (channel ? [channel] : []),
	};
	if (described.album !== undefined) song.album = described.album;
	if (described.date !== undefined) song.date = described.date;
	const durationMs = durationMsOf(video);
	if (durationMs !== undefined) song.durationMs = durationMs;
	song.id = { youtube: video.id };
	return song;
}

/**
 * What an art track's description states, by YouTube's convention, which no page documents: a
 * `Provided to YouTube by` block, then `<title> · <artist> · …`, then the album, with a `Released
 * on:` line further down. A description that doesn't fit gives nothing.
 */
function describedRelease(description: string): {
	artists?: string[];
	album?: string;
	date?: string;
} {
	const text = description.replace(/\r\n?/g, "\n").trim();
	if (!text.startsWith("Provided to YouTube by")) return {};
	const blocks = text.split(/\n[ \t]*\n/).map((block) => block.trim());
	const found: { artists?: string[]; album?: string; date?: string } = {};
	const parts = (blocks[1] ?? "").split(" · ").map((part) => part.trim());
	const artists = parts.slice(1).filter((part) => part !== "");
	if (parts.length >= 2 && artists.length > 0) found.artists = artists;
	const third = blocks[2] ?? "";
	if (
		third !== "" &&
		!third.includes("\n") &&
		!third.startsWith("℗") &&
		!third.startsWith("Released on:")
	) {
		found.album = third;
	}
	const released = /^Released on:\s*(\d{4}-\d{2}-\d{2})\s*$/m.exec(text)?.[1];
	const date = released === undefined ? undefined : normaliseDate(released);
	if (date !== undefined) found.date = date;
	return found;
}

const isoDuration = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/;

/**
 * `contentDetails.duration` (`PT#M#S`, `PT#H#M#S`, `P#DT#H#M#S`) in milliseconds. `P0D`, and any
 * length a live or upcoming broadcast states, is none.
 */
function durationMsOf(video: Video): number | undefined {
	const broadcast = video.snippet?.liveBroadcastContent;
	if (broadcast === "live" || broadcast === "upcoming") return undefined;
	const match = isoDuration.exec(video.contentDetails?.duration?.trim() ?? "");
	if (!match) return undefined;
	const [, days = "0", hours = "0", minutes = "0", seconds = "0"] = match;
	const ms = Math.round(
		(((Number(days) * 24 + Number(hours)) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000,
	);
	return ms > 0 ? ms : undefined;
}

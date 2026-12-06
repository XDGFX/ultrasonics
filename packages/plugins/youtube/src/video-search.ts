import { bestMatch } from "@ultrasonics/matcher";
import { type Log, Song } from "@ultrasonics/plugin-sdk";
import { z } from "zod";
import type { QuotaLedger } from "./quota-ledger.ts";
import { candidateOfVideo, isArtTrack, Video } from "./video-song.ts";
import { type YouTubeClient, YouTubeError } from "./youtube-client.ts";

/** Results asked of one search: enough to hold the art track and the music video (decision 6). */
const searchResults = "25";

/** YouTube's category for Music, which keeps tutorials and reactions out of the results. */
const musicCategory = "10";

const SearchResults = z.object({
	items: z.array(z.object({ id: z.object({ videoId: z.string().nullish() }).nullish() })).nullish(),
});
const VideoList = z.object({ items: z.array(z.unknown()).nullish() });

/**
 * What one search for `song` sends as `q`: its first artist and its title, with `"`, `“`, `”` and
 * `|` removed and a `-` that begins a word dropped, since `-` and `|` are operators there.
 */
export function searchQuery(song: Song): string {
	return `${song.artists[0] ?? ""} ${song.title}`
		.replace(/["“”|]/g, " ")
		.replace(/(^|\s)-+/g, "$1")
		.replace(/\s+/g, " ")
		.trim();
}

/**
 * The video `song` is, by one search and the shared matcher (spec #262, "Resolving a song", step
 * 4): its id, `null` when YouTube has nothing that matches, or `undefined` when no search could be
 * made today or YouTube couldn't answer it, so the song waits. The search is counted when sent.
 */
export async function searchVideo(
	client: YouTubeClient,
	ledger: QuotaLedger,
	song: Song,
	log: Log,
): Promise<string | null | undefined> {
	if (!ledger.reserveSearch()) return undefined;
	try {
		const found = await client.get(SearchResults, "/search", {
			part: "snippet",
			type: "video",
			videoCategoryId: musicCategory,
			maxResults: searchResults,
			q: searchQuery(song),
		});
		const ids = [...new Set((found.items ?? []).flatMap((item) => item.id?.videoId ?? []))];
		if (ids.length === 0) return null;
		const answer = await client.get(VideoList, "/videos", {
			part: "snippet,contentDetails",
			id: ids.join(","),
		});
		const videos = (answer.items ?? []).flatMap((raw) => Video.safeParse(raw).data ?? []);
		// Art tracks first, then the rest, each in the search's order, which `videos.list` needn't keep.
		const ordered = ids
			.flatMap((id) => videos.filter((video) => video.id === id))
			.sort((a, b) => Number(isArtTrack(b)) - Number(isArtTrack(a)));
		const candidates = ordered.flatMap(
			(video) => Song.safeParse(candidateOfVideo(video)).data ?? [],
		);
		return bestMatch(song, candidates)?.candidate.id.youtube ?? null;
	} catch (error) {
		if (!(error instanceof YouTubeError)) throw error;
		if (error.code === "quota" && error.bucket !== undefined) {
			ledger.exhaust(error.bucket);
			return undefined;
		}
		const status = error.status ?? 0;
		// A refusal of one song's search, or of the call that reads its results, isn't the run's:
		// the song waits. An unrecognised 403 may be the search bucket by another name (decision 16).
		if (error.code === "service-error" && (status === 400 || status === 403 || status >= 500)) {
			log.debug(`YouTube could not search for "${song.title}": ${error.message}`);
			return undefined;
		}
		throw error;
	}
}

import { bestMatch, MatchIndex } from "@ultrasonics/matcher";
import type { Log, Song } from "@ultrasonics/plugin-sdk";
import { toSong } from "./song.ts";
import { type SubsonicClient, SubsonicError } from "./subsonic-client.ts";

/** Songs asked of one `search3` request. */
export const pageSize = 500;

/**
 * The most songs a library read holds, which bounds memory against a server that never stops
 * answering. Spec #256 chose it to stay under the container's 1 GB, but
 * `scripts/measure-library-read.ts` found about 125 MiB held per 100,000 songs (2026-12-06), so a
 * library near it is unlikely to fit; the figure is on #258 for a decision.
 */
export const maxLibrarySongs = 500_000;

/**
 * Every song the server holds, read once per output call and never kept between runs: a retag
 * changes a song's id (spec #256, decision 12).
 */
export class SongLibrary {
	readonly #index = new MatchIndex();
	readonly #idSpace: string;

	private constructor(songs: Song[], idSpace: string) {
		this.#index.add(songs);
		this.#idSpace = idSpace;
	}

	/**
	 * Reads the library a page at a time. It advances by what each page held and ends on a page
	 * with nothing new, since a server may cap the page size or repeat itself (decision 14).
	 */
	static async read(client: SubsonicClient, log: Log): Promise<SongLibrary> {
		const started = performance.now();
		const seen = new Set<string>();
		const songs: Song[] = [];
		let requests = 0;
		for (let offset = 0; ; ) {
			const page = await client.librarySongs(offset, pageSize);
			requests++;
			const before = seen.size;
			// Each page is mapped at once and dropped, so memory holds one song per track.
			for (const child of page) {
				// Nothing promises a stable order across pages, so a song can come twice.
				if (seen.has(child.id)) continue;
				seen.add(child.id);
				const song = toSong(child, client.idSpace);
				if (song !== undefined) songs.push(song);
			}
			if (seen.size === before) break;
			if (seen.size > maxLibrarySongs) {
				throw new SubsonicError(
					"service-error",
					`The Subsonic library holds at least ${seen.size} songs, and the most this output reads is ${maxLibrarySongs}`,
				);
			}
			offset += page.length;
		}
		const seconds = ((performance.now() - started) / 1000).toFixed(1);
		log.info(
			`Read the Subsonic library: ${songs.length} songs in ${requests} requests, taking ${seconds} s`,
		);
		return new SongLibrary(songs, client.idSpace);
	}

	/**
	 * The server's id for the track `song` is, or `undefined` when the library doesn't hold it. The
	 * shared matcher alone decides, hard keys included (decision 13).
	 */
	songIdOf(song: Song): string | undefined {
		return bestMatch(song, this.#index.matchesOf(song))?.candidate.id[this.#idSpace];
	}
}

import { bestMatch, MatchIndex } from "@ultrasonics/matcher";
import type { Log, Song } from "@ultrasonics/plugin-sdk";
import { toSong } from "./song.ts";
import { type SubsonicClient, SubsonicError } from "./subsonic-client.ts";

/** Songs asked of one `search3` request. */
export const pageSize = 500;

/**
 * The most songs a library read holds. Measured on Linux under the container's 1 GiB limit, 250,000
 * songs peaked at 635 to 652 MiB, which leaves the server and the other workers their share;
 * 500,000 peaked at 899 MiB, which leaves them nothing (#306).
 */
export const maxLibrarySongs = 250_000;

/**
 * Every song the server holds, read once per output call and never kept between runs: a retag
 * changes a song's id (spec #256, decision 12).
 */
export class SongLibrary {
	readonly #index: MatchIndex;
	readonly #idSpace: string;

	private constructor(index: MatchIndex, idSpace: string) {
		this.#index = index;
		this.#idSpace = idSpace;
	}

	/**
	 * Reads the library a page at a time. It advances by what each page held and ends on a page
	 * with nothing new, since a server may cap the page size or repeat itself (decision 14). A
	 * library the server reports past the ceiling is refused before the first page.
	 */
	static async read(client: SubsonicClient, log: Log): Promise<SongLibrary> {
		const reported = await client.songCount();
		if (reported !== undefined && reported > maxLibrarySongs) {
			throw new SubsonicError(
				"service-error",
				`The Subsonic server reports ${reported} songs in its library, and the most this output can hold in memory is ${maxLibrarySongs}, so nothing was read or written`,
			);
		}
		const started = performance.now();
		const seen = new Set<string>();
		const index = new MatchIndex();
		const shared = new SharedText();
		let held = 0;
		let requests = 0;
		for (let offset = 0; ; ) {
			const page = await client.librarySongs(offset, pageSize);
			requests++;
			const before = seen.size;
			const songs: Song[] = [];
			for (const child of page) {
				// Nothing promises a stable order across pages, so a song can come twice.
				if (seen.has(child.id)) continue;
				seen.add(child.id);
				const song = toSong(child, client.idSpace);
				if (song !== undefined) songs.push(shared.in(song));
			}
			// Indexed a page at a time, so no more than one raw page is held at once (#306).
			index.add(songs);
			held += songs.length;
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
			`Read the Subsonic library: ${held} songs in ${requests} requests, taking ${seconds} s`,
		);
		return new SongLibrary(index, client.idSpace);
	}

	/**
	 * The server's id for the track `song` is, or `undefined` when the library doesn't hold it. The
	 * shared matcher alone decides, hard keys included (decision 13).
	 */
	songIdOf(song: Song): string | undefined {
		return bestMatch(song, this.#index.matchesOf(song))?.candidate.id[this.#idSpace];
	}
}

/**
 * One copy of each album and date across the library, where each song's own page would otherwise
 * hold its own: tracks share an album, and years repeat.
 */
class SharedText {
	readonly #held = new Map<string, string>();

	in(song: Song): Song {
		if (song.album !== undefined) song.album = this.#one(song.album);
		if (song.date !== undefined) song.date = this.#one(song.date);
		return song;
	}

	#one(text: string): string {
		const held = this.#held.get(text);
		if (held !== undefined) return held;
		this.#held.set(text, text);
		return text;
	}
}

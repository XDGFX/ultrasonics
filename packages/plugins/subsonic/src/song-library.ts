import { bestMatch, MatchIndex } from "@ultrasonics/matcher";
import type { Log, Song } from "@ultrasonics/plugin-sdk";
import { toSong } from "./song.ts";
import { type SubsonicClient, SubsonicError } from "./subsonic-client.ts";

/** Songs asked of one `search3` request. */
export const pageSize = 500;

/**
 * The most songs a library read holds: the largest measured size whose peak leaves the server and
 * the other workers their share of the container's 1 GiB (#306).
 */
export const maxLibrarySongs = 250_000;

/** The refusal of a library past the ceiling, `holds` saying how many songs it has. */
const pastTheCeiling = (holds: string) =>
	new SubsonicError(
		"service-error",
		`The Subsonic library holds ${holds}, and the most this output can hold in memory is ${maxLibrarySongs} songs, so nothing was written`,
	);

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
			throw pastTheCeiling(`${reported} songs by the server's count`);
		}
		const started = performance.now();
		const seen = new Set<string>();
		const index = new MatchIndex();
		const interned = new InternedText();
		let indexed = 0;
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
				if (song !== undefined) songs.push(interned.intern(song));
			}
			// Indexed a page at a time, so no more than one raw page is held at once.
			index.add(songs);
			indexed += songs.length;
			if (seen.size === before) break;
			if (seen.size > maxLibrarySongs) throw pastTheCeiling(`at least ${seen.size} songs`);
			offset += page.length;
		}
		const seconds = ((performance.now() - started) / 1000).toFixed(1);
		log.info(
			`Read the Subsonic library: ${indexed} songs in ${requests} requests, taking ${seconds} s`,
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

/** One copy of each album and date across the library: tracks share an album, and years repeat. */
class InternedText {
	readonly #copies = new Map<string, string>();

	/** `song`, its album and date swapped for the copies already held. */
	intern(song: Song): Song {
		if (song.album !== undefined) song.album = this.#copyOf(song.album);
		if (song.date !== undefined) song.date = this.#copyOf(song.date);
		return song;
	}

	#copyOf(text: string): string {
		const copy = this.#copies.get(text);
		if (copy !== undefined) return copy;
		this.#copies.set(text, text);
		return text;
	}
}

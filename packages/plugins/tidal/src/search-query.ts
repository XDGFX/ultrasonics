import type { Song } from "@ultrasonics/plugin-sdk";

/** The longest `filter[query]` Tidal's document allows, in characters. */
export const searchQueryLength = 256;

/** Where a title's version or subtitle begins: its first bracket, dash or colon. */
const titleCut = /[([{\-‐–—:]/;

/** A title or artist with its quotes stripped and its curly apostrophes made straight. */
function clean(value: string): string {
	return value.replace(/["“”]/g, "").replace(/’/g, "'").trim();
}

/** `query` cut to {@link searchQueryLength} characters, counting each emoji as one. */
function fit(query: string): string {
	return [...query].slice(0, searchQueryLength).join("").trim();
}

/**
 * The free-text searches for `song`, in the order to try them, each once: `<title> <first artist>`,
 * then the same with the title cut short (spec #265, "Matching a song"). A song with no artist is
 * searched by its title alone, since a result carrying its ISRC still matches it.
 */
export function searchQueries(song: Song): string[] {
	const artist = clean(song.artists[0] ?? "");
	const cut = song.title.split(titleCut)[0] ?? "";
	const queries = [song.title, cut]
		.map(clean)
		.filter((title) => title !== "")
		.map((title) => fit(artist === "" ? title : `${title} ${artist}`));
	return [...new Set(queries)];
}

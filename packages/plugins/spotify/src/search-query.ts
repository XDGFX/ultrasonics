import type { Song } from "@ultrasonics/plugin-sdk";

/** Where a title's version or subtitle begins: its first bracket, dash or colon. */
const titleCut = /[([{\-‐–—:]/;

/**
 * A title or artist as a search filter may carry it. Spotify answers 400 to an unbalanced `"` and
 * tells ’ from ', which its own titles use (v1 #56).
 */
function clean(value: string): string {
	return value.replace(/["“”]/g, "").replace(/’/g, "'").trim();
}

/**
 * The `track:` and `artist:` searches for `song`, in the order to try them, each once: its title,
 * then its title cut short (spec #183, "Matching a song"). A filter with nothing to say is left
 * out, since a blank one matches everything.
 */
export function fieldQueries(song: Song): string[] {
	const artist = clean(song.artists[0] ?? "");
	const cut = song.title.split(titleCut)[0] ?? "";
	const titles = [song.title, cut].map(clean).filter((title) => title !== "");
	const queries = titles.map(
		(title) => `track:${title}${artist === "" ? "" : ` artist:${artist}`}`,
	);
	return [...new Set(queries)];
}

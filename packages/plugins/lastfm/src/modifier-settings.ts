import { withMeta } from "@ultrasonics/plugin-sdk";
import { z } from "zod";

/** How many similar tracks one request asks Last.fm for; its page states no default and no most. */
export const similarLimit = 50;

/** The most similar songs a playlist gets, and how many a blank `count` gives (spec #271). */
export const songCount = { max: 200, default: 50 } as const;

/** The most songs of one playlist Last.fm is asked about, and how many a blank `seeds` asks about. */
export const seedCount = { max: 50, default: 20 } as const;

/** What stands for the source playlist's name in `name`. */
export const sourceName = "*";

/** What the `modifiers` component makes of each playlist (spec #271, "Instance settings"). */
export const modifierSettings = withMeta(
	z.object({
		name: withMeta(
			z
				.string()
				.trim()
				// One regex for both rules, so the form's `pattern` agrees with the server.
				.regex(
					/^(?=[\s\S]*[^\s*])[^*]*\*?[^*]*$/,
					"Use at most one *, and at least one other character that isn't a space",
				)
				.default(`${sourceName} (similar)`),
			{
				title: "playlist name",
				description: `What to call each new playlist. ${sourceName} stands for the source playlist's name. Use at most one, and at least one other character that isn't a space, so the new name always differs from the source's.`,
			},
		),
		count: withMeta(z.number().int().min(1).max(songCount.max).default(songCount.default), {
			title: "similar songs",
			description: `The most similar songs each playlist gets, up to ${songCount.max}. Blank gives ${songCount.default}. Each song asked about brings back at most ${similarLimit}, so a playlist with one such song gets at most ${similarLimit}.`,
		}),
		seeds: withMeta(z.number().int().min(1).max(seedCount.max).default(seedCount.default), {
			title: "songs to ask about",
			description: `How many of the playlist's songs Last.fm is asked about, up to ${seedCount.max}, spread evenly through the playlist. Blank asks about ${seedCount.default}. Each is one request.`,
		}),
		keepOriginals: withMeta(z.boolean().default(false), {
			title: "keep the playlist's own songs",
			description: "When on, the playlist's songs come first, then the similar ones.",
		}),
	}),
	{
		description:
			"Turns each playlist into a new one of similar songs from Last.fm. Only the new playlists go on: the ones they were made from are not passed through. Each song asked about costs one request to Last.fm.",
	},
);
export type ModifierSettings = z.output<typeof modifierSettings>;

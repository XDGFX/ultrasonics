import { withMeta } from "@ultrasonics/plugin-sdk";
import { z } from "zod";

/**
 * The output's instance settings (spec #262, "Instance settings"). There is no match threshold,
 * which is the matcher's (#104), and no quota setting (decision 3).
 */
export const outputSettings = z.object({
	existing: withMeta(z.enum(["append", "update"]).default("append"), {
		title: "existing playlists",
		description: "Append adds the videos a playlist doesn't hold yet. Update mirrors the source.",
		warning:
			"Videos in the YouTube playlist that aren't in the source are removed. Each removal uses as much quota as adding a video.",
	}),
	visibility: withMeta(z.enum(["private", "unlisted", "public"]).default("private"), {
		title: "new playlists",
		description: "Who can see a playlist this creates. Playlists you already have keep theirs.",
	}),
});
export type OutputSettings = z.output<typeof outputSettings>;

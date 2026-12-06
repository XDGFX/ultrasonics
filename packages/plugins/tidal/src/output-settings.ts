import { withMeta } from "@ultrasonics/plugin-sdk";
import { z } from "zod";

/**
 * The output's instance settings (spec #265, "Instance settings (`outputs`)"). There is no match
 * threshold: the matcher owns that (#104).
 */
export const outputSettings = z.object({
	existing: withMeta(z.enum(["append", "update"]).default("append"), {
		title: "existing playlists",
		description: "Append adds the tracks a playlist doesn't hold yet. Update mirrors the source.",
		warning: "Update removes tracks from the Tidal playlist that aren't in the source.",
	}),
	// Tidal's API creates only public and unlisted playlists, so nothing here is called private.
	visibility: withMeta(z.enum(["unlisted", "public"]).default("unlisted"), {
		title: "new playlists",
		description: "Who can open a playlist this creates. Playlists you already have keep theirs.",
		warning:
			"Tidal's API can't create a private playlist. Unlisted is the closest it offers, and anyone who has the playlist's link can open it.",
	}),
});
export type OutputSettings = z.output<typeof outputSettings>;

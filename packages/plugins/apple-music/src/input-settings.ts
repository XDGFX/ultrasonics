import { withMeta } from "@ultrasonics/plugin-sdk";
import { z } from "zod";
import { type OtherLink, otherLinkOf, parsePlaylistLink } from "./playlist-link.ts";

/** The entries of a comma-separated list, trimmed, blanks dropped. */
export function listEntries(value: string): string[] {
	return value
		.split(",")
		.map((entry) => entry.trim())
		.filter((entry) => entry !== "");
}

/** What each refusal says; the entry is quoted beside it (spec #269, "Instance settings"). */
export const refusal = {
	blank: "Paste at least one playlist link",
	album: "is an album link. Only playlist links can be read.",
	song: "is a song link. Only playlist links can be read.",
	library:
		'is a playlist in your own library, which only you can open. In Apple Music, choose Share, then Copy Link, and paste that link. It contains "pl.u-".',
	other: "Not an Apple Music playlist link:",
} as const satisfies Record<OtherLink | "blank", string>;

function refusalOf(entry: string): string {
	const kind = otherLinkOf(entry);
	return kind === "other" ? `${refusal.other} "${entry}"` : `"${entry}" ${refusal[kind]}`;
}

/** What the `inputs` component reads (spec #269, "Instance settings"). */
export const inputSettings = z.object({
	playlists: withMeta(
		z
			.string()
			.trim()
			.superRefine((value, ctx) => {
				const entries = listEntries(value);
				if (entries.length === 0) ctx.addIssue({ code: "custom", message: refusal.blank });
				for (const entry of entries) {
					if (parsePlaylistLink(entry) === undefined) {
						ctx.addIssue({ code: "custom", message: refusalOf(entry) });
					}
				}
			}),
		{
			title: "playlist links",
			description:
				"Comma-separated music.apple.com playlist links, copied with Share, then Copy Link. No Apple account is used. ultrasonics reads the playlist's public page, which holds only its first 300 songs and no ISRCs, so a longer playlist is cut off at 300.",
			placeholder: "https://music.apple.com/au/playlist/…/pl.…",
		},
	),
});
export type InputSettings = z.output<typeof inputSettings>;

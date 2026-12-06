import { withMeta } from "@ultrasonics/plugin-sdk";
import { z } from "zod";

const linkHosts = new Set(["tidal.com", "listen.tidal.com"]);

/** The entries of a comma-separated list, trimmed, blanks dropped. */
export function listEntries(value: string): string[] {
	return value
		.split(",")
		.map((entry) => entry.trim())
		.filter((entry) => entry !== "");
}

/**
 * The playlist id an entry names, or `undefined` when it names none: an `https` link on
 * `tidal.com` or `listen.tidal.com` whose path ends `/playlist/<id>`, any query ignored, or else
 * anything with no `/` and no whitespace, taken as an id. Tidal's ids are opaque, so no pattern is
 * applied to one (spec #265, decision 14).
 */
export function playlistIdOf(entry: string): string | undefined {
	if (!/[/\s]/.test(entry)) return entry;
	let url: URL;
	try {
		url = new URL(entry);
	} catch {
		return undefined;
	}
	if (url.protocol !== "https:" || !linkHosts.has(url.hostname)) return undefined;
	const id = /\/playlist\/([^/]+)\/?$/.exec(url.pathname)?.[1];
	if (id === undefined) return undefined;
	try {
		return decodeURIComponent(id);
	} catch {
		return undefined;
	}
}

const all = withMeta(
	z.object({
		source: z.literal("all"),
		exclude: withMeta(z.string().optional(), {
			title: "leave out",
			description:
				"Comma-separated names. * matches anything, ? one character. Case doesn't matter.",
		}),
	}),
	{
		title: "all my playlists",
		description: "Every playlist you created or collaborate on.",
	},
);

const chosen = withMeta(
	z.object({
		source: z.literal("chosen"),
		playlists: withMeta(
			z
				.string()
				.trim()
				.min(1, "Paste at least one playlist link")
				.superRefine((value, ctx) => {
					const entries = listEntries(value);
					if (entries.length === 0) {
						ctx.addIssue({ code: "custom", message: "Paste at least one playlist link" });
					}
					for (const entry of entries) {
						if (playlistIdOf(entry) === undefined) {
							ctx.addIssue({
								code: "custom",
								message: `Not a Tidal playlist link or id: "${entry}"`,
							});
						}
					}
				}),
			{
				title: "playlist links",
				description: "Comma-separated links to Tidal playlists. A playlist's id works too.",
				placeholder: "https://tidal.com/playlist/…",
			},
		),
	}),
	{
		title: "playlists i choose",
		description: "Any playlist your account can open, yours or not.",
	},
);

const favourites = withMeta(
	z.object({
		source: z.literal("favourites"),
		name: withMeta(z.string().trim().min(1).default("favourite tracks"), {
			title: "playlist name",
			description: "What to call your favourite tracks on the way through.",
		}),
	}),
	{
		title: "favourite tracks",
		description: "Your favourite tracks, as one playlist.",
		warning: "Songs come newest first, by when you added them.",
	},
);

/**
 * What the `inputs` component reads (spec #265, "Instance settings"). `all` comes first because a
 * new slot takes the first variant's defaults, and only `all` is valid before anything is typed.
 */
export const inputSettings = z.discriminatedUnion("source", [all, chosen, favourites]);
export type InputSettings = z.output<typeof inputSettings>;

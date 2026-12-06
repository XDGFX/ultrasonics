import { withMeta } from "@ultrasonics/plugin-sdk";
import { z } from "zod";

/** A playlist id's format isn't documented, so a bare id is taken loosely (spec #259). */
const bareId = /^[A-Za-z0-9_-]{13,64}$/;

/** The entries of a comma-separated list, trimmed, blanks dropped. */
export function listEntries(value: string): string[] {
	return value
		.split(",")
		.map((entry) => entry.trim())
		.filter((entry) => entry !== "");
}

/**
 * The playlist id an entry names, or `undefined` when it names none: a link on `youtube.com` or a
 * subdomain with a `list` parameter, whatever its path, or a bare id.
 */
export function playlistIdOf(entry: string): string | undefined {
	if (bareId.test(entry)) return entry;
	const url = URL.parse(entry);
	if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) return undefined;
	const host = url.hostname.toLowerCase();
	if (host !== "youtube.com" && !host.endsWith(".youtube.com")) return undefined;
	return url.searchParams.get("list")?.trim() || undefined;
}

/** The value `videos` takes to keep only music, and the one that keeps every video. */
export const videoChoices = { music: "music", all: "all" } as const;

/** How a warning about left-out videos tells the user to keep them; the form shows raw values. */
export const keepEveryVideo = `Set videos to ${videoChoices.all} to keep the ones that aren't music.`;

const videos = withMeta(
	z.enum([videoChoices.music, videoChoices.all]).default(videoChoices.music),
	{
		title: "videos",
		description: `${videoChoices.music} keeps only music: a YouTube Music song, or a video YouTube files under Music. ${videoChoices.all} keeps every video, music or not.`,
	},
);

const all = withMeta(
	z.object({
		source: z.literal("all"),
		exclude: withMeta(z.string().optional(), {
			title: "leave out",
			description:
				"Comma-separated names. * matches anything, ? one character. Case doesn't matter.",
		}),
		videos,
	}),
	{
		title: "all my playlists",
		description:
			"Every playlist you own. To read a playlist you saved from another channel, paste its link under playlists i choose.",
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
								message: `Not a YouTube playlist link or id: "${entry}"`,
							});
						}
					}
				}),
			{
				title: "playlist links",
				description:
					"Comma-separated. Copy a playlist's link from YouTube or YouTube Music: any link with list= in it works, and so does the id on its own.",
				placeholder: "https://www.youtube.com/playlist?list=…",
			},
		),
		videos,
	}),
	{
		title: "playlists i choose",
		description: "Only the playlists you link, in the order you list them.",
	},
);

const liked = withMeta(
	z.object({
		source: z.literal("liked"),
		name: withMeta(z.string().trim().min(1).default("liked videos"), {
			title: "playlist name",
			description: "What to call your liked videos on the way through.",
		}),
		videos,
	}),
	{
		title: "liked videos",
		description: "Your Liked videos, as one playlist.",
		warning: "Videos come newest first, by when you liked them.",
	},
);

/**
 * What the `inputs` component reads (spec #259, "Instance settings"). `all` comes first because a
 * new slot takes the first variant's defaults, and only `all` is valid before anything is typed.
 */
export const inputSettings = z.discriminatedUnion("source", [all, chosen, liked]);
export type InputSettings = z.output<typeof inputSettings>;

import { type Playlist, StrictSongDict } from "@ultrasonics/plugin-sdk";
import { z } from "zod";

/** Each playlist as the song dict holds it, held to the strict shape: no nulls, no blanks. */
const playlists = z.array(z.unknown()).transform((value, ctx): Playlist[] => {
	const parsed = StrictSongDict.safeParse({ version: 1, playlists: value });
	if (parsed.success) return parsed.data.playlists;
	for (const issue of parsed.error.issues) {
		ctx.addIssue({ code: "custom", message: issue.message, path: issue.path.slice(1) });
	}
	return z.NEVER;
});

/**
 * Version 1 of what the webhook output sends (ADR-0042). Not exported from the package: the
 * plugin's page is the public description, and the tests parse every body they receive with this.
 */
export const WebhookPayload = z
	.object({
		version: z.literal(1),
		delivery: z.uuid(),
		sentAt: z.iso.datetime({ precision: 3 }),
		applet: z.object({ id: z.string().min(1) }).strict(),
		run: z.object({ id: z.string().min(1) }).strict(),
		playlists,
	})
	.strict();
export type WebhookPayload = z.output<typeof WebhookPayload>;

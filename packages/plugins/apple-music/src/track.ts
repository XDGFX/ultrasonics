import type { SongInput } from "@ultrasonics/plugin-sdk";
import { z } from "zod";

const Link = z.object({ title: z.string().nullish().catch(undefined) });
const links = z.array(Link).nullish().catch(undefined);

/** A track as the page's track list carries it. Only a title is needed to carry the song. */
const Track = z.object({
	title: z.string(),
	artistName: z.string().nullish().catch(undefined),
	subtitleLinks: links,
	tertiaryLinks: links,
	duration: z.number().nullish().catch(undefined),
	showExplicitBadge: z.boolean().nullish().catch(undefined),
	contentDescriptor: z
		.object({
			kind: z.string(),
			identifiers: z.object({ storeAdamID: z.string() }),
		})
		.nullish()
		.catch(undefined),
});

export const blankToAbsent = (value: string | null | undefined) => {
	const trimmed = value?.trim();
	return trimmed ? trimmed : undefined;
};

/** Apple adds these to an album's name for display; no other service's album names carry them. */
const displaySuffix = / - (?:Single|EP)$/;

/**
 * One item of the track list as a song, or `undefined` when it has no title (spec #269, "Mapping a
 * track to a `Song`"). The page has no ISRC and no date. An `isDisabled` item is carried: the song
 * exists.
 */
export function songOf(raw: unknown): SongInput | undefined {
	const track = Track.safeParse(raw).data;
	const title = blankToAbsent(track?.title);
	if (!track || title === undefined) return undefined;
	const credited = (track.subtitleLinks ?? []).flatMap((link) => blankToAbsent(link.title) ?? []);
	const displayed = blankToAbsent(track.artistName);
	// `artistName` joins the artists for display; `subtitleLinks` lists them one by one.
	const artists = credited.length > 0 || displayed === undefined ? credited : [displayed];
	const song: SongInput = { title, artists };
	const album = blankToAbsent(track.tertiaryLinks?.[0]?.title?.trim().replace(displaySuffix, ""));
	if (album !== undefined) song.album = album;
	const { duration } = track;
	if (typeof duration === "number" && Number.isInteger(duration) && duration > 0) {
		song.durationMs = duration;
	}
	if (typeof track.showExplicitBadge === "boolean") song.explicit = track.showExplicitBadge;
	const id = blankToAbsent(track.contentDescriptor?.identifiers.storeAdamID);
	if (track.contentDescriptor?.kind === "song" && id !== undefined) {
		song.id = { "apple-music": id };
	}
	return song;
}

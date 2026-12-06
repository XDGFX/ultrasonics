import { normaliseDate, normaliseIsrc, type SongInput } from "@ultrasonics/plugin-sdk";
import { z } from "zod";

const Ref = z.object({ id: z.string(), type: z.string() });
const ToMany = z.object({ data: z.array(Ref).nullish() }).nullish();

/** A `tracks` resource object; every attribute may be missing. */
export const TrackResource = z.object({
	id: z.string().min(1),
	type: z.literal("tracks"),
	attributes: z
		.object({
			title: z.string().nullish(),
			version: z.string().nullish(),
			isrc: z.string().nullish(),
			duration: z.string().nullish(),
			explicit: z.boolean().nullish(),
		})
		.nullish(),
	relationships: z.object({ artists: ToMany, albums: ToMany }).nullish(),
});
export type TrackResource = z.output<typeof TrackResource>;

/** Loose, so an included track keeps its `relationships` for `TrackResource` to read. */
const Resource = z.looseObject({
	id: z.string(),
	type: z.string(),
	attributes: z.record(z.string(), z.unknown()).nullish(),
});
type Resource = z.output<typeof Resource>;

/** A document's `included`, kept loose: a resource that doesn't parse is simply not found. */
export const Included = z.array(z.unknown()).nullish();

/** The included resources, by `type:id`, as relationships point at them. */
export type IncludedIndex = ReadonlyMap<string, Resource>;

export function includedIndex(included: readonly unknown[] | null | undefined): IncludedIndex {
	const index = new Map<string, Resource>();
	for (const raw of included ?? []) {
		const parsed = Resource.safeParse(raw);
		if (parsed.success) index.set(`${parsed.data.type}:${parsed.data.id}`, parsed.data);
	}
	return index;
}

const blankToAbsent = (value: unknown) => {
	const trimmed = typeof value === "string" ? value.trim() : undefined;
	return trimmed ? trimmed : undefined;
};

const attribute = (index: IncludedIndex, ref: z.output<typeof Ref>, name: string) =>
	index.get(`${ref.type}:${ref.id}`)?.attributes?.[name];

/** `PT4M3S`, the document's ISO 8601 duration, in whole milliseconds; `undefined` when it isn't one. */
export function durationMsOf(duration: string): number | undefined {
	const match = /^PT(?=\d)(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(duration.trim());
	if (!match) return undefined;
	const [, hours = "0", minutes = "0", seconds = "0"] = match;
	const ms = Math.round((Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * 1000);
	return ms > 0 ? ms : undefined;
}

/**
 * A track as a song, or `undefined` when its title is blank (spec #265, "Mapping a track to a
 * Song"). Its artists and album come from `index`. Blank optional fields are left out (ADR-0023).
 */
export function mapTrack(track: TrackResource, index: IncludedIndex): SongInput | undefined {
	const attributes = track.attributes ?? {};
	const bare = blankToAbsent(attributes.title);
	if (bare === undefined) return undefined;
	const version = blankToAbsent(attributes.version);
	// The version is part of the title elsewhere, and the matcher reads it there (decision 13).
	const title =
		version !== undefined && !bare.toLowerCase().includes(version.toLowerCase())
			? `${bare} (${version})`
			: bare;
	const song: SongInput = {
		title,
		artists: (track.relationships?.artists?.data ?? []).flatMap(
			(ref) => blankToAbsent(attribute(index, ref, "name")) ?? [],
		),
	};
	const albumRef = track.relationships?.albums?.data?.[0];
	if (albumRef) {
		const album = blankToAbsent(attribute(index, albumRef, "title"));
		if (album !== undefined) song.album = album;
		const releaseDate = blankToAbsent(attribute(index, albumRef, "releaseDate"));
		const date = releaseDate === undefined ? undefined : normaliseDate(releaseDate);
		if (date !== undefined) song.date = date;
	}
	const rawIsrc = blankToAbsent(attributes.isrc);
	const isrc = rawIsrc === undefined ? undefined : normaliseIsrc(rawIsrc);
	if (isrc !== undefined) song.isrc = isrc;
	const durationMs = attributes.duration ? durationMsOf(attributes.duration) : undefined;
	if (durationMs !== undefined) song.durationMs = durationMs;
	if (typeof attributes.explicit === "boolean") song.explicit = attributes.explicit;
	song.id = { tidal: track.id };
	return song;
}

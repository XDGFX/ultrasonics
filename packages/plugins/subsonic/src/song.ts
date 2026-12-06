import { normaliseDate, normaliseIsrc, Song } from "@ultrasonics/plugin-sdk";
import type { Child } from "./subsonic-client.ts";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A server's structured credits when it sends any, else its one artist string. */
function artistsOf(child: Child): string[] {
	const credited = (child.artists ?? []).flatMap((artist) =>
		artist.name?.trim() ? [artist.name] : [],
	);
	if (credited.length > 0) return credited;
	return child.artist?.trim() ? [child.artist] : [];
}

function explicitOf(status: string | undefined): boolean | undefined {
	if (status === "explicit") return true;
	return status === "clean" ? false : undefined;
}

/**
 * A song the server lists as a song dict entry, or `undefined` for a directory or an entry with no
 * title. `location` is never set: `path` is relative to the server's library, so it is no
 * `file://` URI anyone can open (spec #256, "The song mapping").
 */
export function toSong(child: Child, idSpace: string): Song | undefined {
	if (child.isDir === true) return undefined;
	const parsed = Song.safeParse({
		title: child.title,
		artists: artistsOf(child),
		album: child.album,
		// Whole seconds, which is inside the matcher's length window.
		durationMs:
			child.duration && child.duration > 0 ? Math.round(child.duration * 1000) : undefined,
		date: child.year === undefined ? undefined : normaliseDate(child.year),
		// The song dict holds one ISRC (ADR-0023): the first the server gives that is one.
		isrc: (child.isrc ?? []).map(normaliseIsrc).find((isrc) => isrc !== undefined),
		explicit: explicitOf(child.explicitStatus),
		id: {
			[idSpace]: child.id,
			// Navidrome sends the recording MBID here, which is what `musicbrainz` holds (ADR-0023 §2).
			...(uuid.test(child.musicBrainzId ?? "") ? { musicbrainz: child.musicBrainzId } : {}),
		},
	});
	return parsed.data;
}

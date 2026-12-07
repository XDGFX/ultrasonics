import { extname } from "node:path";
import { playlistStem } from "@ultrasonics/plugin-local-playlists/m3u";
import type { Song } from "@ultrasonics/plugin-sdk";

/** Longest folder name, in UTF-16 units: readable on a car's display, well inside Windows' paths. */
export const FOLDER_NAME_LIMIT = 64;
/** Longest file name, number and extension included, in UTF-16 units. */
export const FILE_NAME_LIMIT = 100;

/** A name with case and Unicode form set aside: names sharing a key are one folder. */
export const nameKey = (name: string) => name.normalize("NFC").toLowerCase();

/**
 * `name` as FAT32 and exFAT hold it, or `undefined` when nothing is left. Characters outside the
 * Basic Multilingual Plane go before `playlistStem`, so a name they led still loses its leading dots.
 */
function cleanName(name: string): string | undefined {
	return playlistStem(name.normalize("NFC").replace(/[\u{10000}-\u{10FFFF}]/gu, ""));
}

/** `name` cut to `limit` UTF-16 units, every one a whole character once the astral ones are gone. */
const cut = (name: string, limit: number) => name.slice(0, limit).replace(/[.\s]+$/, "");

/** The folder a playlist is exported to, or `undefined` when its name leaves no characters. */
export function folderName(playlist: string): string | undefined {
	const name = cleanName(playlist);
	return name === undefined ? undefined : cut(name, FOLDER_NAME_LIMIT);
}

/** The digits every number in a playlist of `length` songs is padded to. */
export const numberWidth = (length: number) => Math.max(3, String(length).length);

/** A source file's extension, lower-cased, or nothing when it isn't a short run of letters or digits. */
function extensionOf(source: string): string {
	const extension = extname(source).toLowerCase();
	return /^\.[a-z0-9]{1,5}$/.test(extension) ? extension : "";
}

/** `<n> <artists> - <title><ext>`, the name a song's copy has in its playlist's folder. */
export function songFileName(position: number, width: number, song: Song, source: string): string {
	const number = String(position).padStart(width, "0");
	const extension = extensionOf(source);
	const label = cleanName(
		song.artists.length > 0 ? `${song.artists.join(", ")} - ${song.title}` : song.title,
	);
	if (label === undefined) return `${number}${extension}`;
	return `${cut(`${number} ${label}`, FILE_NAME_LIMIT - extension.length)}${extension}`;
}

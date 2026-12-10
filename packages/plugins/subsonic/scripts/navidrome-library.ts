// Writes the home server's Navidrome library (#242, spec #241 decision 3): sine tones as FLAC, with
// known tags, from which the fixtures in `test/fixtures/` are to be recorded. Run by hand with
// ffmpeg on the PATH: `bun scripts/navidrome-library.ts <directory>`. The files are not committed.
import { mkdirSync } from "node:fs";
import { dirname, join, posix } from "node:path";

export type LibraryTrack = {
	title: string;
	/** Navidrome appends it to the title in brackets, by default (`Subsonic.AppendSubtitle`). */
	subtitle?: string;
	artists: readonly string[];
	album: string;
	albumArtist: string;
	trackNumber: number;
	year: number;
	seconds: number;
	isrc?: string;
	musicBrainzRecordingId?: string;
};

/**
 * The first six are the songs of `test/fixtures/search3.json`, so a recorded fixture keeps its
 * cases. The rest add the cross-script and decorated titles the matcher's tests use.
 */
export const library: readonly LibraryTrack[] = [
	{
		title: "Low Tide",
		artists: ["Ada Marsh"],
		album: "Harbour Lights",
		albumArtist: "Ada Marsh",
		trackNumber: 1,
		year: 2019,
		seconds: 214,
		isrc: "QZTST1900001",
		musicBrainzRecordingId: "0f6b7a52-3c1d-4e8f-9a2b-5d7c1e4f8a01",
	},
	{
		title: "Night Bus",
		artists: ["Ada Marsh", "Tom Vale"],
		album: "Harbour Lights",
		albumArtist: "Ada Marsh",
		trackNumber: 2,
		year: 2019,
		seconds: 187,
		isrc: "QZTST1900002",
		musicBrainzRecordingId: "0f6b7a52-3c1d-4e8f-9a2b-5d7c1e4f8a02",
	},
	{
		title: "Paper Boats",
		artists: ["The Quiet Hours"],
		album: "Paper Boats",
		albumArtist: "The Quiet Hours",
		trackNumber: 1,
		year: 2021,
		seconds: 242,
	},
	{
		title: "Glass Houses",
		artists: ["The Quiet Hours"],
		album: "Paper Boats",
		albumArtist: "The Quiet Hours",
		trackNumber: 2,
		year: 2021,
		seconds: 199,
	},
	{
		title: "Señorita Luna",
		artists: ["Banda Aurora"],
		album: "Fiesta (Deluxe Edition)",
		albumArtist: "Banda Aurora",
		trackNumber: 4,
		year: 2008,
		seconds: 163,
		isrc: "QZTST0800005",
	},
	{
		title: "Static",
		subtitle: "Live",
		artists: ["Tom Vale"],
		album: "Live at the Mill",
		albumArtist: "Tom Vale",
		trackNumber: 7,
		year: 2016,
		seconds: 305,
		musicBrainzRecordingId: "0f6b7a52-3c1d-4e8f-9a2b-5d7c1e4f8a06",
	},
	{
		title: "Белые ночи",
		artists: ["Лиза Орлова"],
		album: "Северный ветер",
		albumArtist: "Лиза Орлова",
		trackNumber: 1,
		year: 2012,
		seconds: 231,
		isrc: "QZTST1200007",
		musicBrainzRecordingId: "0f6b7a52-3c1d-4e8f-9a2b-5d7c1e4f8a07",
	},
	{
		title: "夜の電車",
		artists: ["青木ハル"],
		album: "東京線",
		albumArtist: "青木ハル",
		trackNumber: 1,
		year: 2017,
		seconds: 198,
		isrc: "QZTST1700008",
		musicBrainzRecordingId: "0f6b7a52-3c1d-4e8f-9a2b-5d7c1e4f8a08",
	},
	{
		title: "Καλοκαίρι",
		artists: ["Νίκος Αλεξίου"],
		album: "Θάλασσα",
		albumArtist: "Νίκος Αλεξίου",
		trackNumber: 1,
		year: 2014,
		seconds: 176,
		isrc: "QZTST1400009",
		musicBrainzRecordingId: "0f6b7a52-3c1d-4e8f-9a2b-5d7c1e4f8a09",
	},
	{
		title: "Low Tide - 2023 Remaster",
		artists: ["Ada Marsh"],
		album: "Harbour Lights (Remastered)",
		albumArtist: "Ada Marsh",
		trackNumber: 1,
		year: 2023,
		seconds: 215,
		isrc: "QZTST2300010",
		musicBrainzRecordingId: "0f6b7a52-3c1d-4e8f-9a2b-5d7c1e4f8a10",
	},
	{
		title: "Glass Houses (Radio Edit)",
		artists: ["The Quiet Hours"],
		album: "Glass Houses",
		albumArtist: "The Quiet Hours",
		trackNumber: 1,
		year: 2021,
		seconds: 171,
		isrc: "QZTST2100011",
		musicBrainzRecordingId: "0f6b7a52-3c1d-4e8f-9a2b-5d7c1e4f8a11",
	},
	{
		title: "Harbour Song (feat. Tom Vale)",
		artists: ["Ada Marsh", "Tom Vale"],
		album: "Harbour Lights",
		albumArtist: "Ada Marsh",
		trackNumber: 3,
		year: 2019,
		seconds: 203,
		isrc: "QZTST1900012",
		musicBrainzRecordingId: "0f6b7a52-3c1d-4e8f-9a2b-5d7c1e4f8a12",
	},
	{
		title: "Night Bus [Extended Mix]",
		artists: ["Ada Marsh", "Tom Vale"],
		album: "Night Bus (Remixes)",
		albumArtist: "Ada Marsh",
		trackNumber: 1,
		year: 2020,
		seconds: 362,
		isrc: "QZTST2000013",
		musicBrainzRecordingId: "0f6b7a52-3c1d-4e8f-9a2b-5d7c1e4f8a13",
	},
];

/** Navidrome splits an artist tag on this by default into `artists`, and serves `artist` as written. */
export const ARTIST_SEPARATOR = " / ";

/** The title Navidrome serves, with the subtitle appended as `Subsonic.AppendSubtitle` does. */
function servedTitle(track: LibraryTrack): string {
	return track.subtitle ? `${track.title} (${track.subtitle})` : track.title;
}

/**
 * Where a track's file goes, relative to the library: `<album artist>/<album>/<nn> - <title>.flac`,
 * the `path` the fixtures show.
 */
export function libraryPath(track: LibraryTrack): string {
	// A slash would make a directory, and the rest trip up some filesystems.
	const safe = (part: string) => part.replace(/[/\\:*?"<>|]/g, "_");
	const number = String(track.trackNumber).padStart(2, "0");
	const file = `${number} - ${safe(servedTitle(track))}.flac`;
	// The `path` Navidrome reports uses `/`, whatever OS wrote the library.
	return posix.join(safe(track.albumArtist), safe(track.album), file);
}

/** The ffmpeg command line that writes `track` under `directory`: a tone at `frequency` hertz. */
export function ffmpegArguments(
	track: LibraryTrack,
	directory: string,
	frequency: number,
): string[] {
	// Vorbis comments, read by Navidrome's tag mapping. MusicBrainz's own tagger writes the
	// recording id as MUSICBRAINZ_TRACKID, and Navidrome serves it as the song's `musicBrainzId`.
	const tags: [string, string | number | undefined][] = [
		["TITLE", track.title],
		["SUBTITLE", track.subtitle],
		["ARTIST", track.artists.join(ARTIST_SEPARATOR)],
		["ALBUM", track.album],
		["ALBUMARTIST", track.albumArtist],
		["TRACKNUMBER", track.trackNumber],
		["DATE", track.year],
		["ISRC", track.isrc],
		["MUSICBRAINZ_TRACKID", track.musicBrainzRecordingId],
	];
	return [
		"ffmpeg",
		"-hide_banner",
		"-loglevel",
		"error",
		"-y",
		"-f",
		"lavfi",
		"-i",
		`sine=frequency=${frequency}:sample_rate=8000:duration=${track.seconds}`,
		...tags.flatMap(([key, value]) =>
			value === undefined ? [] : ["-metadata", `${key}=${value}`],
		),
		"-c:a",
		"flac",
		join(directory, libraryPath(track)),
	];
}

if (import.meta.main) {
	const directory = process.argv[2];
	if (!directory) {
		console.error("Usage: bun scripts/navidrome-library.ts <directory>");
		process.exit(2);
	}
	for (const [index, track] of library.entries()) {
		// A distinct pitch per track, so two files never have the same audio.
		const command = ffmpegArguments(track, directory, 220 + 20 * index);
		mkdirSync(dirname(command.at(-1) ?? directory), { recursive: true });
		const result = Bun.spawnSync(command, { stdout: "inherit", stderr: "inherit" });
		if (!result.success) {
			console.error(`ffmpeg failed on ${libraryPath(track)}`);
			process.exit(1);
		}
	}
	console.log(`Wrote ${library.length} tracks under ${directory}.`);
}

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { toSong } from "../src/song.ts";
import search3 from "../test/fixtures/search3.json";
import {
	ARTIST_SEPARATOR,
	ffmpegArguments,
	type LibraryTrack,
	library,
	libraryPath,
} from "./navidrome-library.ts";

const track: LibraryTrack = {
	title: "AC/DC: Live?",
	artists: ["Ada Marsh", "Tom Vale"],
	album: "Harbour Lights",
	albumArtist: "Ada Marsh",
	trackNumber: 3,
	year: 2019,
	seconds: 187,
};

/** The `-metadata` pairs of a command line, as a record. */
function tagsOf(args: string[]): Record<string, string> {
	const tags: Record<string, string> = {};
	for (const [index, arg] of args.entries()) {
		if (arg !== "-metadata") continue;
		const [key, ...value] = (args[index + 1] ?? "").split("=");
		tags[key ?? ""] = value.join("=");
	}
	return tags;
}

describe("ffmpegArguments", () => {
	test("writes a tone of the track's length to its library path", () => {
		const args = ffmpegArguments(track, "/library", 440);
		expect(args).toContain("sine=frequency=440:sample_rate=8000:duration=187");
		expect(args.at(-1)).toBe(join("/library", libraryPath(track)));
	});

	test("joins the artists on the separator Navidrome splits on", () => {
		expect(tagsOf(ffmpegArguments(track, "/library", 440)).ARTIST).toBe("Ada Marsh / Tom Vale");
	});

	test("leaves out the tags a track has no value for", () => {
		const keys = Object.keys(tagsOf(ffmpegArguments(track, "/library", 440)));
		expect(keys).not.toContain("ISRC");
		expect(keys).not.toContain("MUSICBRAINZ_TRACKID");
		expect(keys).not.toContain("SUBTITLE");
	});
});

test("a title's slash stays inside its file name", () => {
	expect(libraryPath(track)).toBe("Ada Marsh/Harbour Lights/03 - AC_DC_ Live_.flac");
});

test("every track has its own file", () => {
	expect(new Set(library.map(libraryPath)).size).toBe(library.length);
});

// Re-recording the fixtures from this library must keep what they hold.
test.each(search3.response["subsonic-response"].searchResult3.song.map((s) => [s.title, s]))(
	"the library holds the fixture's %p as it was written",
	(_, fixture) => {
		const found = library.find((t) => libraryPath(t) === fixture.path);
		expect(found).toMatchObject({
			trackNumber: fixture.track,
			year: fixture.year,
			seconds: fixture.duration,
			album: fixture.album,
		});
		expect(found?.isrc).toBe(fixture.isrc[0]);
		expect(found?.musicBrainzRecordingId).toBe(fixture.musicBrainzId || undefined);
	},
);

// A mistyped ISRC or recording id would be dropped by the plugin, as Navidrome serves the tags.
test.each(library.filter((t) => t.isrc || t.musicBrainzRecordingId).map((t) => [t.title, t]))(
	"the plugin keeps the ids written for %p",
	(_, written) => {
		const tags = tagsOf(ffmpegArguments(written, "/library", 440));
		const song = toSong(
			{
				id: "1",
				title: tags.TITLE,
				artists: (tags.ARTIST ?? "").split(ARTIST_SEPARATOR).map((name) => ({ id: name, name })),
				album: tags.ALBUM,
				duration: written.seconds,
				isrc: tags.ISRC ? [tags.ISRC] : [],
				musicBrainzId: tags.MUSICBRAINZ_TRACKID ?? "",
			},
			"subsonic:test",
		);
		expect(song?.isrc).toBe(written.isrc);
		expect(song?.id.musicbrainz).toBe(written.musicBrainzRecordingId);
	},
);

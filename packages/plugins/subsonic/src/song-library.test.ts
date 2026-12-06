import { heapStats } from "bun:jsc";
import { expect, test } from "bun:test";
import { generatedId, taggedSong } from "../test/fake-subsonic.ts";
import { fakeServers, passwordGrant } from "../test/run-plugin.ts";
import { SongLibrary } from "./song-library.ts";
import { grantFields, SubsonicClient } from "./subsonic-client.ts";

const startFake = fakeServers();
const quiet = { debug() {}, info() {}, warn() {}, error() {} };

/** A client of a fake whose library holds `songs` tagged songs. */
async function clientOf(songs: number): Promise<SubsonicClient> {
	const server = startFake();
	for (let n = 0; n < songs; n++) server.addSong(taggedSong(n));
	return SubsonicClient.connect(grantFields.parse(passwordGrant(server.url)), quiet);
}

/** What the JavaScript heap holds once everything unreachable is collected. */
function retainedBytes(): number {
	Bun.gc(true);
	const { heapSize, extraMemorySize } = heapStats();
	return heapSize + extraMemorySize;
}

/**
 * The ceiling was measured with a library holding what this test finds as 1,100 to 1,230 bytes a
 * song (#306); the read before it held about 1,650. Between the two, it catches a read that keeps
 * raw pages again without tripping on the heap's own noise.
 */
const mostBytesPerSong = 1_400;

test("a read library holds only its songs and their index, within the bytes a song the ceiling allows", async () => {
	// A small library read first compiles the code and fills the matcher's caches, which no song
	// holds. Its songs may outlive the first measure, which can only understate the bytes a song.
	await SongLibrary.read(await clientOf(500), quiet);
	const songs = 50_000;
	const client = await clientOf(songs);

	const before = retainedBytes();
	const library = await SongLibrary.read(client, quiet);
	const perSong = (retainedBytes() - before) / songs;

	// Asked after measuring, which keeps the library alive until then.
	const last = { title: "x", artists: [], id: { [client.idSpace]: generatedId(songs - 1) } };
	expect(library.songIdOf(last)).toBe(generatedId(songs - 1));
	expect(perSong).toBeLessThan(mostBytesPerSong);
});

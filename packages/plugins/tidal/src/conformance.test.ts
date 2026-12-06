import { afterAll } from "bun:test";
import { runConformance } from "@ultrasonics/plugin-sdk/conformance";
import { fakeToken, playlistIds, startFakeTidal } from "../test/fake-tidal.ts";
import { createTidalPlugin } from "./index.ts";

const server = startFakeTidal();
afterAll(() => server.stop());

runConformance(createTidalPlugin({ apiBase: server.apiBase }), {
	instanceSettings: {
		inputs: {
			valid: [
				{ source: "all" },
				{ source: "all", exclude: "gym, road *" },
				{ source: "chosen", playlists: `https://tidal.com/playlist/${playlistIds.focus}` },
				{
					source: "chosen",
					playlists: `https://listen.tidal.com/playlist/${playlistIds.gym}?u, ${playlistIds.roadTrip}`,
				},
				{ source: "chosen", playlists: playlistIds.someoneElses },
				{ source: "favourites" },
				{ source: "favourites", name: "loved" },
			],
			invalid: [
				{ source: "chosen", playlists: "" },
				{ source: "chosen", playlists: " , ," },
				{ source: "chosen", playlists: "https://tidal.com/album/12345" },
				{ source: "chosen", playlists: "https://example.com/playlist/abc" },
				{ source: "chosen", playlists: "focus playlist" },
				{ source: "chosen", playlists: "https://tidal.com/playlist/%E0" },
				{ source: "followed" },
				{ source: "favourites", name: "" },
			],
		},
		outputs: {
			valid: [{}, { existing: "update" }, { visibility: "public" }],
			invalid: [{ visibility: "private" }, { existing: "replace" }],
		},
	},
	credentials: { accessToken: fakeToken },
});

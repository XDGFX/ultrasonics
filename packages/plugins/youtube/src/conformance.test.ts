import { afterAll } from "bun:test";
import { runConformance } from "@ultrasonics/plugin-sdk/conformance";
import { fakeToken, playlistIds, startFakeYouTube } from "../test/fake-youtube.ts";
import { createYouTubePlugin } from "./index.ts";

const server = startFakeYouTube();
afterAll(() => server.stop());

runConformance(createYouTubePlugin({ apiBase: server.apiBase }), {
	instanceSettings: {
		inputs: {
			valid: [
				{ source: "all" },
				{ source: "all", exclude: "gym, road *", videos: "all" },
				{
					source: "chosen",
					playlists: `https://www.youtube.com/playlist?list=${playlistIds.focus}`,
				},
				{
					source: "chosen",
					playlists: `https://music.youtube.com/playlist?list=${playlistIds.album}, ${playlistIds.roadTrip}`,
					videos: "all",
				},
				{
					source: "chosen",
					playlists: `https://www.youtube.com/watch?v=MusicVid003&list=${playlistIds.saved}`,
				},
				{ source: "liked" },
				{ source: "liked", name: "loved", videos: "all" },
			],
			invalid: [
				{ source: "chosen", playlists: "https://www.youtube.com/watch?v=MusicVid003" },
				{ source: "chosen", playlists: `https://example.com/playlist?list=${playlistIds.focus}` },
				{ source: "chosen", playlists: "my workout mix" },
				{ source: "chosen", playlists: "" },
				{ source: "chosen", playlists: " , ," },
				{ source: "chosen", playlists: "PLshort" },
				{ source: "watch-later" },
				{ source: "all", videos: "shorts" },
				{ source: "liked", name: "" },
			],
		},
		outputs: {
			valid: [{}, { existing: "update" }, { visibility: "unlisted" }, { visibility: "public" }],
			invalid: [{ existing: "replace" }, { visibility: "friends" }],
		},
	},
	credentials: { accessToken: fakeToken },
});

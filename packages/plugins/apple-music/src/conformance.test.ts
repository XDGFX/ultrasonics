import { afterAll } from "bun:test";
import { runConformance } from "@ultrasonics/plugin-sdk/conformance";
import { playlists, startFakeAppleMusic } from "../test/fake-apple-music.ts";
import { createAppleMusicPlugin } from "./index.ts";

const server = startFakeAppleMusic();
afterAll(() => server.stop());

const { hits, topSongs, shared } = playlists;

runConformance(createAppleMusicPlugin({ siteBase: server.siteBase }), {
	instanceSettings: {
		inputs: {
			valid: [
				{ playlists: `https://music.apple.com/au/playlist/${hits.slug}/${hits.id}` },
				{
					playlists: `https://music.apple.com/au/playlist/${hits.id}, https://music.apple.com/au/playlist/${topSongs.slug}/${topSongs.id}?ls=1`,
				},
				{ playlists: `https://music.apple.com/au/playlist/${shared.slug}/${shared.id}` },
			],
			invalid: [
				{ playlists: "  " },
				{ playlists: "https://music.apple.com/au/album/the-art-of-loving/1817609257" },
				{ playlists: "https://music.apple.com/au/song/so-easy-to-fall-in-love/1817609507" },
				{
					playlists:
						"https://music.apple.com/au/album/so-easy-to-fall-in-love/1817609257?i=1817609507",
				},
				{ playlists: "https://music.apple.com/library/playlist/p.V7VYlrRT4oEOzK" },
				{ playlists: hits.id },
				{ playlists: `https://music.apple.com/playlist/${hits.slug}/${hits.id}` },
				{ playlists: "https://open.spotify.com/playlist/37i9dQZF1DWZeKCadgRdKQ" },
			],
		},
	},
});

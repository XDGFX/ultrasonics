import { definePlugin } from "@ultrasonics/plugin-sdk";
import { outputSettings } from "./output-settings.ts";
import { exportPlaylists } from "./playlist-folders.ts";

/**
 * Copies each playlist's music files into a folder of its own, with an `.m3u` beside them (spec
 * #344). No auth, no persistent settings and no `test()`: the folder is an instance setting, which
 * a test never sees.
 */
export default definePlugin({
	name: "folder-export",
	description:
		"Copies each playlist's music files into a folder of its own, with a playlist file, for a USB stick, an SD card or a car",
	version: "1.0.0",
	mode: ["playlists"],
	instanceSettings: { outputs: outputSettings },
	run: {
		outputs: (ctx) => exportPlaylists(ctx),
	},
});

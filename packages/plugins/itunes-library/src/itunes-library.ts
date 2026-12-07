import { pathMapping } from "@ultrasonics/plugin-local-playlists/path-mapping";
import { definePlugin } from "@ultrasonics/plugin-sdk";
import { inputSettings } from "./input-settings.ts";
import { readLibrary } from "./library-input.ts";

/**
 * Playlists from a library or playlist exported from Music or iTunes as XML (spec #352). No service auth:
 * there is no service, and no `test()`, since the file is an instance setting a test never sees.
 */
export const itunesLibrary = definePlugin({
	name: "itunes-library",
	description: "Reads playlists from a library or playlist exported from Music or iTunes as XML",
	version: "1.0.0",
	mode: ["playlists"],
	persistentSettings: pathMapping,
	instanceSettings: { inputs: inputSettings },
	run: {
		inputs: (ctx) => readLibrary(ctx.instance, ctx.persistent, ctx.log),
	},
});

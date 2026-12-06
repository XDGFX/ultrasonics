import { defineAuth, definePlugin, type TestResult } from "@ultrasonics/plugin-sdk";
import { inputSettings, readPlaylists } from "./playlist-input.ts";
import { outputSettings, writePlaylists } from "./playlist-output.ts";
import { grantFields, pluginVersion, SubsonicClient, SubsonicError } from "./subsonic-client.ts";

export const subsonic = definePlugin({
	name: "subsonic",
	description: "Reads and writes playlists on a Subsonic-compatible server such as Navidrome",
	version: pluginVersion,
	mode: ["playlists"],
	auth: defineAuth({ service: "subsonic", flow: "token", fields: grantFields }),
	instanceSettings: { inputs: inputSettings, outputs: outputSettings },
	run: {
		async inputs(ctx) {
			return readPlaylists(await ctx.auth.get(), ctx.instance, ctx.log);
		},
		async outputs(ctx) {
			const grant = await ctx.auth.get();
			return writePlaylists(grant, ctx.instance, ctx.songs.playlists, ctx.log, ctx);
		},
	},
	/** The probe and one signed-in `ping`, so a wrong password costs one failed sign-in. */
	async test(ctx): Promise<TestResult> {
		try {
			await SubsonicClient.connect(await ctx.auth.get(), ctx.log);
			return { ok: true };
		} catch (error) {
			if (!(error instanceof SubsonicError)) throw error;
			const code = error.code === "service-error" ? "misconfigured" : error.code;
			return { ok: false, code, message: error.message };
		}
	},
});

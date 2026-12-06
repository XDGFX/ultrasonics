import { definePlugin } from "@ultrasonics/plugin-sdk";
import { inputSettings } from "./input-settings.ts";
import { defaultTimeoutMs } from "./page-request.ts";
import { readPlaylists } from "./playlist-input.ts";

export interface AppleMusicPluginOptions {
	/** The site's origin: `https://music.apple.com`, or a fake's in tests. */
	siteBase: string;
	/** How long one request may take; tests pass a short one. */
	timeoutMs?: number;
}

/**
 * The Apple Music plugin against one site, so tests can point it at a fake (spec #269). It reads
 * the public pages of shared playlists and nothing else, with no service auth and no credentials.
 */
export function createAppleMusicPlugin(options: AppleMusicPluginOptions) {
	const request = { siteBase: options.siteBase, timeoutMs: options.timeoutMs ?? defaultTimeoutMs };
	return definePlugin({
		name: "apple-music",
		description: "Reads shared Apple Music playlists by link, up to their first 300 songs",
		version: "1.0.0",
		mode: ["playlists"],
		instanceSettings: { inputs: inputSettings },
		run: {
			async inputs(ctx) {
				return readPlaylists(request, ctx.instance, ctx.log);
			},
		},
	});
}

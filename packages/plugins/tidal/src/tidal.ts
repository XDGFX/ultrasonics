import { defineAuth, definePlugin } from "@ultrasonics/plugin-sdk";
import { z } from "zod";

export interface TidalPluginOptions {
	/** The API base: `https://openapi.tidal.com/v2`, or a fake's in tests. */
	apiBase: string;
	/** How a rate-limit wait is spent; tests pass one that returns at once. */
	sleep?: (ms: number) => Promise<void>;
}

/**
 * Every scope the input and the output use, declared at once: a Tidal app's scopes are ticked by
 * hand on its dashboard, so widening later would send every user back there (spec #265, decision 4).
 */
export const scopes = [
	"playlists.read",
	"playlists.write",
	"collection.read",
	"search.read",
	"user.read",
] as const;

/** The Tidal plugin against one API, so tests can point it at a fake (spec #265). */
export function createTidalPlugin(_options: TidalPluginOptions) {
	return definePlugin({
		name: "tidal",
		description: "Reads and writes playlists on your Tidal account",
		version: "1.0.0",
		mode: ["playlists"],
		auth: defineAuth({ service: "tidal", flow: "oauth2-pkce", scopes }),
		instanceSettings: { inputs: z.object({}) },
		run: {
			async inputs() {
				return { playlists: [] };
			},
		},
	});
}

import { defineAuth, definePlugin, type Log, type TestResult } from "@ultrasonics/plugin-sdk";
import { z } from "zod";
import { inputSettings } from "./input-settings.ts";
import { readPlaylists } from "./playlist-input.ts";
import { outputSettings, writePlaylists } from "./playlist-output.ts";
import { rateLimit, SpotifyClient, SpotifyError } from "./spotify-client.ts";

export interface SpotifyPluginOptions {
	/** The Web API base: `https://api.spotify.com/v1`, or a fake's in tests. */
	apiBase: string;
	/** How a rate-limit wait is spent; tests pass one that returns at once. */
	sleep?: (ms: number) => Promise<void>;
}

/**
 * Read access to the user's playlists and Liked Songs, and leave to change their playlists, both
 * private and public (spec #183, decision 1). One grant serves input and output applets alike.
 */
export const scopes = [
	"playlist-read-private",
	"playlist-read-collaborative",
	"user-library-read",
	"playlist-modify-private",
	"playlist-modify-public",
] as const;

const notOnUserList =
	"This Spotify account isn't on your app's user list. Development mode allows five users, added under User Management.";

/** The Spotify plugin against one Web API, so tests can point it at a fake (spec #136). */
export function createSpotifyPlugin(options: SpotifyPluginOptions) {
	const sleep = options.sleep ?? ((ms: number) => Bun.sleep(ms));
	const clientFor = (
		auth: { get(): Promise<{ accessToken: string }> },
		log: Log,
		totalWaitMs: number = rateLimit.totalWaitMs,
	) =>
		new SpotifyClient({
			apiBase: options.apiBase,
			accessToken: async () => (await auth.get()).accessToken,
			log,
			sleep,
			totalWaitMs,
		});

	return definePlugin({
		name: "spotify",
		description: "Reads and writes playlists on your Spotify account",
		version: "1.0.0",
		mode: ["playlists"],
		auth: defineAuth({ service: "spotify", flow: "oauth2-pkce", scopes }),
		instanceSettings: { inputs: inputSettings, outputs: outputSettings },
		run: {
			async inputs(ctx) {
				return readPlaylists(clientFor(ctx.auth, ctx.log), ctx.instance, ctx.log);
			},
			async outputs(ctx) {
				const client = clientFor(ctx.auth, ctx.log, rateLimit.outputTotalWaitMs);
				return writePlaylists(client, ctx.instance, ctx.songs.playlists, ctx.log, ctx);
			},
		},
		async test(ctx): Promise<TestResult> {
			try {
				await clientFor(ctx.auth, ctx.log).get(z.unknown(), "/me");
				return { ok: true };
			} catch (error) {
				if (!(error instanceof SpotifyError)) throw error;
				if (error.code === "invalid-credentials") {
					return { ok: false, code: "invalid-credentials", message: error.message };
				}
				if (error.code === "unreachable") {
					return { ok: false, code: "unreachable", message: error.message };
				}
				const message = error.status === 403 ? notOnUserList : error.message;
				return { ok: false, code: "misconfigured", message };
			}
		},
	});
}

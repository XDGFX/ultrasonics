import { defineAuth, definePlugin, type Log, type TestResult } from "@ultrasonics/plugin-sdk";
import { z } from "zod";
import { inputSettings } from "./input-settings.ts";
import { outputSettings } from "./output-settings.ts";
import { readPlaylists } from "./playlist-input.ts";
import { writePlaylists } from "./playlist-output.ts";
import { TidalClient, TidalError } from "./tidal-client.ts";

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

/** What `test()` says when Tidal refuses the app, usually for a scope left unticked. */
export const appRefused =
	"Tidal refused this app. Check that the scopes ultrasonics asks for are ticked on your app at developer.tidal.com/dashboard.";

/** The Tidal plugin against one API, so tests can point it at a fake (spec #265). */
export function createTidalPlugin(options: TidalPluginOptions) {
	const sleep = options.sleep ?? ((ms: number) => Bun.sleep(ms));
	const clientFor = (auth: { get(): Promise<{ accessToken: string }> }, log: Log) =>
		new TidalClient({
			apiBase: options.apiBase,
			accessToken: async () => (await auth.get()).accessToken,
			log,
			sleep,
		});

	return definePlugin({
		name: "tidal",
		description: "Reads and writes playlists on your Tidal account",
		version: "1.0.0",
		mode: ["playlists"],
		auth: defineAuth({ service: "tidal", flow: "oauth2-pkce", scopes }),
		instanceSettings: { inputs: inputSettings, outputs: outputSettings },
		run: {
			async inputs(ctx) {
				return readPlaylists(clientFor(ctx.auth, ctx.log), ctx.instance, ctx.log);
			},
			async outputs(ctx) {
				const client = clientFor(ctx.auth, ctx.log);
				return writePlaylists(client, ctx.instance, ctx.songs.playlists, ctx.log, ctx);
			},
		},
		async test(ctx): Promise<TestResult> {
			try {
				await clientFor(ctx.auth, ctx.log).get(z.unknown(), "/users/me");
				return { ok: true };
			} catch (error) {
				if (!(error instanceof TidalError)) throw error;
				if (error.code === "invalid-credentials" || error.code === "unreachable") {
					return { ok: false, code: error.code, message: error.message };
				}
				const message = error.status === 403 ? appRefused : error.message;
				return { ok: false, code: "misconfigured", message };
			}
		},
	});
}

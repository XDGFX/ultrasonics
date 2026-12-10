import { defineAuth, definePlugin, type Log, type TestResult } from "@ultrasonics/plugin-sdk";
import { z } from "zod";
import { inputSettings } from "./input-settings.ts";
import { MatchCache } from "./match-cache.ts";
import { outputSettings } from "./output-settings.ts";
import { readPlaylists } from "./playlist-input.ts";
import { writePlaylists } from "./playlist-output.ts";
import { QuotaLedger } from "./quota-ledger.ts";
import { openStore } from "./store.ts";
import { YouTubeClient, YouTubeError } from "./youtube-client.ts";

export interface YouTubePluginOptions {
	/** The Data API base: `https://www.googleapis.com/youtube/v3`, or a fake's in tests. */
	apiBase: string;
	/** How a rate-limit wait is spent; tests pass one that returns at once. */
	sleep?: (ms: number) => Promise<void>;
	/** The time, in epoch milliseconds, which sets the quota's Pacific day; tests pass a clock. */
	now?: () => number;
}

/**
 * Leave to manage the user's YouTube account, which covers every read the input makes and the
 * output's writes; a grant made for reading alone reconnects once (spec #262, decision 1).
 */
export const scopes = ["https://www.googleapis.com/auth/youtube"] as const;

/** The YouTube plugin against one Data API, so tests can point it at a fake (spec #259). */
export function createYouTubePlugin(options: YouTubePluginOptions) {
	const sleep = options.sleep ?? ((ms: number) => Bun.sleep(ms));
	const now = options.now ?? Date.now;
	const clientFor = (auth: { get(): Promise<{ accessToken: string }> }, log: Log) =>
		new YouTubeClient({
			apiBase: options.apiBase,
			accessToken: async () => (await auth.get()).accessToken,
			log,
			sleep,
		});

	return definePlugin({
		name: "youtube",
		description: "Reads and writes playlists on your YouTube account",
		version: "1.0.0",
		mode: ["playlists"],
		auth: defineAuth({ service: "youtube", flow: "oauth2", scopes }),
		instanceSettings: { inputs: inputSettings, outputs: outputSettings },
		run: {
			async inputs(ctx) {
				return readPlaylists(clientFor(ctx.auth, ctx.log), ctx.instance, ctx.log);
			},
			async outputs(ctx) {
				const store = openStore(ctx.configDir, now(), ctx.log);
				const cache = new MatchCache(store, now);
				try {
					const call = {
						client: clientFor(ctx.auth, ctx.log),
						settings: ctx.instance,
						ledger: new QuotaLedger(store, now),
						cache,
						log: ctx.log,
					};
					return await writePlaylists(call, ctx.songs.playlists, ctx);
				} finally {
					// Nothing about YouTube is kept past 30 days (spec #262, decision 10).
					cache.purge();
					store.close(true);
				}
			},
		},
		async test(ctx): Promise<TestResult> {
			try {
				const channels = await clientFor(ctx.auth, ctx.log).get(Channels, "/channels", {
					part: "id",
					mine: "true",
				});
				if ((channels.items ?? []).length === 0) {
					return { ok: false, code: "misconfigured", message: noChannel };
				}
				return { ok: true };
			} catch (error) {
				if (!(error instanceof YouTubeError)) throw error;
				return failure(error);
			}
		},
	});
}

/** What `test()` says when the Google account has no YouTube channel to read. */
export const noChannel =
	"This Google account has no YouTube channel. Open YouTube, create a channel, then test again.";

const Channels = z.object({ items: z.array(z.unknown()).nullish() });

/** How a failed `test()` request reads to the user (spec #259, "`test()`"). */
function failure(error: YouTubeError): TestResult {
	switch (error.code) {
		case "invalid-credentials":
			return { ok: false, code: "invalid-credentials", message: error.message };
		// YouTube answered, but can't serve the request now: a used-up quota, or a rate limit.
		case "quota":
		case "rate-limited":
		case "unreachable":
			return { ok: false, code: "unreachable", message: error.message };
		case "service-error":
			if (error.status === 404) return { ok: false, code: "misconfigured", message: noChannel };
			if (error.status === 403) {
				return {
					ok: false,
					code: "misconfigured",
					message: `Google refused the request (${error.reason ?? "no reason given"}). Check that YouTube Data API v3 is enabled in your Google Cloud project.`,
				};
			}
			if (error.status !== undefined && error.status >= 500) {
				return { ok: false, code: "unreachable", message: error.message };
			}
			return { ok: false, code: "misconfigured", message: error.message };
	}
}

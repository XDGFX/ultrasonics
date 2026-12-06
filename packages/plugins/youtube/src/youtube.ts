import { defineAuth, definePlugin, type Log, type TestResult } from "@ultrasonics/plugin-sdk";
import { z } from "zod";
import { inputSettings } from "./input-settings.ts";
import { readPlaylists } from "./playlist-input.ts";
import { YouTubeClient, YouTubeError } from "./youtube-client.ts";

export interface YouTubePluginOptions {
	/** The Data API base: `https://www.googleapis.com/youtube/v3`, or a fake's in tests. */
	apiBase: string;
	/** How a rate-limit wait is spent; tests pass one that returns at once. */
	sleep?: (ms: number) => Promise<void>;
}

/** Read access and nothing more; the output widens it to `youtube` (spec #259, decision 5). */
export const scopes = ["https://www.googleapis.com/auth/youtube.readonly"] as const;

/** The YouTube plugin against one Data API, so tests can point it at a fake (spec #259). */
export function createYouTubePlugin(options: YouTubePluginOptions) {
	const sleep = options.sleep ?? ((ms: number) => Bun.sleep(ms));
	const clientFor = (auth: { get(): Promise<{ accessToken: string }> }, log: Log) =>
		new YouTubeClient({
			apiBase: options.apiBase,
			accessToken: async () => (await auth.get()).accessToken,
			log,
			sleep,
		});

	return definePlugin({
		name: "youtube",
		description: "Reads playlists and liked videos from your YouTube account",
		version: "1.0.0",
		mode: ["playlists"],
		auth: defineAuth({ service: "youtube", flow: "oauth2", scopes }),
		instanceSettings: { inputs: inputSettings },
		run: {
			async inputs(ctx) {
				return readPlaylists(clientFor(ctx.auth, ctx.log), ctx.instance, ctx.log);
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

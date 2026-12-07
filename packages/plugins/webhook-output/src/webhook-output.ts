import { defineAuth, definePlugin } from "@ultrasonics/plugin-sdk";
import { type DeliveryLimits, deliver } from "./delivery.ts";
import { outputSettings } from "./output-settings.ts";
import { signingFields } from "./signing-secret.ts";

export type WebhookOutputOptions = DeliveryLimits;

/** The limits the registered plugin runs with (spec #341, decisions 10 and 11). */
export const defaultLimits: WebhookOutputOptions = {
	timeoutMs: 30_000,
	maxBodyBytes: 16 * 1024 * 1024,
};

/**
 * The webhook output with its limits, so tests can shorten them (spec #341). No persistent
 * settings and no `test()`: there is nothing to check before an applet gives an address.
 */
export function createWebhookOutputPlugin(options: WebhookOutputOptions) {
	return definePlugin({
		name: "webhook-output",
		description: "Sends each run's playlists to an address you choose, as signed JSON",
		version: "1.0.0",
		mode: ["playlists"],
		auth: defineAuth({ service: "webhook-output", flow: "token", fields: signingFields }),
		instanceSettings: { outputs: outputSettings },
		run: {
			async outputs(ctx) {
				const grant = await ctx.auth.get();
				return deliver(ctx.songs, {
					url: ctx.instance.url,
					grant,
					appletId: ctx.appletId,
					runId: ctx.runId,
					limits: options,
					log: ctx.log,
				});
			},
		},
	});
}

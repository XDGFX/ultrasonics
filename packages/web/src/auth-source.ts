import type { AuthSourceSettings } from "./api-client.ts";

export type AuthSourceField = keyof AuthSourceSettings["fixed"];

/** The configuration setting that fixes each field when it's set (ADR-0043 §2). */
export const configurationName = {
	source: "AUTH_SOURCE",
	trustedProxies: "TRUSTED_PROXIES",
	proxyUserHeader: "PROXY_USER_HEADER",
} as const satisfies Record<AuthSourceField, string>;

/** Each source's words: a short one for the settings row, and the panel's sentence for its choice. */
export const authSources = {
	bootstrapped: {
		summary: "no login",
		help: "no login. whoever can reach this page is the owner. for a network you trust.",
	},
	proxy: {
		summary: "behind your reverse proxy",
		help: "a reverse proxy in front of ultrasonics logs people in.",
	},
} as const satisfies Record<AuthSourceSettings["source"], { summary: string; help: string }>;

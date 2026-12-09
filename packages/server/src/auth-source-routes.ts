import { Hono } from "hono";
import { AuthSourceChange, type AuthSourceSettings, type ValidationIssue } from "./api.ts";
import type { AppEnv } from "./app-env.ts";
import {
	type AuthSourceSetting,
	type EffectiveAuthSource,
	letsIn,
	rangesOf,
	type StoredAuthSource,
} from "./auth-source-setting.ts";
import { displayAddress, inRanges, parseIpRange } from "./ip-range.ts";
import { jsonBody } from "./validation.ts";

/** Each field's configuration setting, which fixes it when set. */
export const CONFIGURATION_NAMES = {
	source: "AUTH_SOURCE",
	trustedProxies: "TRUSTED_PROXIES",
	proxyUserHeader: "PROXY_USER_HEADER",
} as const;

/** What a refused change says, by cause; the settings screen shows each at its field. */
export const AUTH_SOURCE_ISSUES = {
	fixed: (name: string) => `Set by ${name} in your configuration. Change it there.`,
	notAnAddress: (entry: string) => `${entry} is neither an address nor a CIDR`,
	noTrustedProxies:
		"Add your reverse proxy's own address, such as 172.30.0.2. Name that one address, not its subnet.",
	untrusted: (address: string) =>
		`This request came from ${address}, which isn't a trusted address. Open ultrasonics through your reverse proxy and save from there, or you'd lock yourself out.`,
	noHeader: (header: string) =>
		`This request has no ${header} header, so your reverse proxy isn't logging you in. Save from a page your proxy has logged you in to, or you'd lock yourself out.`,
};

const settingsOf = ({
	source,
	trustedProxies,
	proxyUserHeader,
	fixed,
}: EffectiveAuthSource): AuthSourceSettings => ({
	source,
	trustedProxies: [...trustedProxies],
	proxyUserHeader,
	fixed,
});

const sameList = (a: readonly string[], b: readonly string[]) =>
	a.length === b.length && a.every((entry, index) => entry === b[index]);

/** A fixed field sent with a value other than configuration's. */
function fixedIssues(change: AuthSourceChange, current: EffectiveAuthSource): ValidationIssue[] {
	const differs = {
		source: change.source !== undefined && change.source !== current.source,
		trustedProxies:
			change.trustedProxies !== undefined &&
			!sameList(change.trustedProxies, current.trustedProxies),
		proxyUserHeader:
			change.proxyUserHeader !== undefined && change.proxyUserHeader !== current.proxyUserHeader,
	};
	return (Object.keys(CONFIGURATION_NAMES) as (keyof typeof CONFIGURATION_NAMES)[])
		.filter((field) => current.fixed[field] && differs[field])
		.map((field) => ({
			path: [field],
			message: AUTH_SOURCE_ISSUES.fixed(CONFIGURATION_NAMES[field]),
		}));
}

/**
 * `GET` and `PUT /api/instance/auth-source` (ADR-0043 §2). A save that leaves the source `proxy` is
 * refused unless the request making it would itself get in under the new settings, judged on its
 * connecting address, so nobody locks themselves out from the screen.
 */
export function authSourceRoutes(authSource: AuthSourceSetting) {
	return new Hono<AppEnv>()
		.get("/", (c) => c.json(settingsOf(authSource.current())))
		.put("/", jsonBody(AuthSourceChange), async (c) => {
			const body = c.req.valid("json");
			const change: AuthSourceChange = {
				...body,
				...(body.trustedProxies
					? { trustedProxies: body.trustedProxies.map((e) => e.trim()) }
					: {}),
			};
			const current = authSource.current();
			const issues = fixedIssues(change, current);
			change.trustedProxies?.forEach((entry, index) => {
				if (!parseIpRange(entry)) {
					issues.push({
						path: ["trustedProxies", index],
						message: AUTH_SOURCE_ISSUES.notAnAddress(entry),
					});
				}
			});
			if (issues.length > 0) return c.json({ issues }, 422);

			const next: StoredAuthSource = {
				source: change.source ?? current.source,
				trustedProxies: change.trustedProxies ?? [...current.trustedProxies],
				proxyUserHeader: change.proxyUserHeader ?? current.proxyUserHeader,
			};
			if (next.source === "proxy") {
				if (next.trustedProxies.length === 0) {
					const issue = { path: ["trustedProxies"], message: AUTH_SOURCE_ISSUES.noTrustedProxies };
					return c.json({ issues: [issue] }, 422);
				}
				const ranges = rangesOf(next.trustedProxies);
				const { address } = c.var.source;
				if (!letsIn({ ranges }, address, c.req.header(next.proxyUserHeader))) {
					const issue = inRanges(address, ranges)
						? {
								path: ["proxyUserHeader"],
								message: AUTH_SOURCE_ISSUES.noHeader(next.proxyUserHeader),
							}
						: {
								path: ["trustedProxies"],
								message: AUTH_SOURCE_ISSUES.untrusted(
									displayAddress(address ?? "an unknown address"),
								),
							};
					return c.json({ issues: [issue] }, 422);
				}
			}
			return c.json(settingsOf(await authSource.save(next)));
		});
}

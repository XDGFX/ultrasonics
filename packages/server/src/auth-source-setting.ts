import type { OpenDatabase } from "@ultrasonics/db";
import { authStore } from "@ultrasonics/db/auth-store";
import { z } from "zod";
import { type AuthSourceFixed, ProxyUserHeader, SelfHostAuthSource } from "./api.ts";
import type { ConfigurationProblem } from "./configuration.ts";
import { type IpRange, inRanges, parseIpRange } from "./ip-range.ts";

/** The `instance_settings` key the auth source is stored under (ADR-0043 §2). */
export const AUTH_SOURCE_KEY = "auth-source";

/** The auth source, its trusted proxies and its login header, as stored. */
export const StoredAuthSource = z.object({
	source: SelfHostAuthSource,
	/** Addresses and CIDRs as typed, each one `parseIpRange` accepts. */
	trustedProxies: z.array(z.string().refine((entry) => parseIpRange(entry) !== undefined)),
	proxyUserHeader: ProxyUserHeader,
});
export type StoredAuthSource = z.infer<typeof StoredAuthSource>;

/** What an install with no stored row runs on. */
export const DEFAULT_AUTH_SOURCE: StoredAuthSource = {
	source: "bootstrapped",
	trustedProxies: [],
	proxyUserHeader: "Remote-User",
};

/** The fields configuration sets, each of which it then fixes. */
export type ConfiguredAuthSource = Partial<Omit<StoredAuthSource, "trustedProxies">> & {
	trustedProxies?: readonly string[];
};

/** The settings in effect, which one request reads once and keeps until it finishes. */
export interface EffectiveAuthSource extends StoredAuthSource {
	ranges: readonly IpRange[];
	fixed: AuthSourceFixed;
}

export const UNREADABLE_AUTH_SOURCE =
	"The auth source stored in the database can't be read. Set AUTH_SOURCE to bootstrapped or proxy to choose one.";

export const PROXY_NEEDS_TRUSTED_PROXIES =
	"AUTH_SOURCE=proxy needs TRUSTED_PROXIES: your reverse proxy's own address, such as 172.30.0.2 in compose.proxy.yaml. Name that one address, not its subnet, and publish no port of ultrasonics' own: anything else that can reach the port from a trusted address is let in as the owner.";

/**
 * Whether a request gets in under `proxy` (ADR-0015 §4): it comes from a trusted address and names
 * a user in the login header. The session middleware and the lockout guard both ask this alone.
 */
export function letsIn(
	settings: Pick<EffectiveAuthSource, "ranges">,
	address: string | undefined,
	header: string | undefined,
): boolean {
	return inRanges(address, settings.ranges) && (header?.trim() ?? "") !== "";
}

/** The auth source in effect: read per request, and changed by a save with no restart. */
export interface AuthSourceSetting {
	current(): EffectiveAuthSource;
	/** Stores `next` and puts it in effect from the next request. Fixed fields are the caller's to keep. */
	save(next: StoredAuthSource): Promise<EffectiveAuthSource>;
}

export type OpenedAuthSourceSetting =
	| { ok: true; setting: AuthSourceSetting }
	| { ok: false; problem: ConfigurationProblem };

/** The trusted proxies as ranges, skipping any entry `parseIpRange` refuses. */
export function rangesOf(trustedProxies: readonly string[]): IpRange[] {
	return trustedProxies.flatMap((entry) => parseIpRange(entry) ?? []);
}

function effectiveOf(row: StoredAuthSource, fixed: AuthSourceFixed): EffectiveAuthSource {
	return { ...row, ranges: rangesOf(row.trustedProxies), fixed };
}

/**
 * Reads the stored row and lays configuration over it field by field. Each configured field is
 * written through, so a line that let its owner back in keeps them in once it is removed. A row that
 * doesn't parse is refused, never read as `bootstrapped`, unless `AUTH_SOURCE` chooses again.
 */
export async function openAuthSourceSetting(
	db: OpenDatabase,
	configured: ConfiguredAuthSource,
): Promise<OpenedAuthSourceSetting> {
	const settings = authStore(db).instanceSettings;
	const stored = await settings.get(AUTH_SOURCE_KEY);
	const parsed = stored === undefined ? undefined : StoredAuthSource.safeParse(stored);
	if (parsed?.success === false && configured.source === undefined) {
		return { ok: false, problem: { setting: "AUTH_SOURCE", message: UNREADABLE_AUTH_SOURCE } };
	}
	const base = parsed?.data ?? DEFAULT_AUTH_SOURCE;
	const row: StoredAuthSource = {
		source: configured.source ?? base.source,
		trustedProxies: [...(configured.trustedProxies ?? base.trustedProxies)],
		proxyUserHeader: configured.proxyUserHeader ?? base.proxyUserHeader,
	};
	if (row.source === "proxy" && row.trustedProxies.length === 0) {
		return {
			ok: false,
			problem: { setting: "TRUSTED_PROXIES", message: PROXY_NEEDS_TRUSTED_PROXIES },
		};
	}
	const fixed: AuthSourceFixed = {
		source: configured.source !== undefined,
		trustedProxies: configured.trustedProxies !== undefined,
		proxyUserHeader: configured.proxyUserHeader !== undefined,
	};
	if (Object.values(fixed).some(Boolean)) await settings.put(AUTH_SOURCE_KEY, row);

	let current = effectiveOf(row, fixed);
	return {
		ok: true,
		setting: {
			current: () => current,
			async save(next) {
				const row = StoredAuthSource.parse(next);
				await settings.put(AUTH_SOURCE_KEY, row);
				current = effectiveOf(row, fixed);
				return current;
			},
		},
	};
}

import type { OpenDatabase } from "@ultrasonics/db";
import { authStore } from "@ultrasonics/db/auth-store";
import { Hono } from "hono";
import { type NetworkAccess, NetworkAccessChange } from "./api.ts";
import type { AppEnv } from "./app-env.ts";
import { notFound } from "./error-response.ts";
import { type IpRange, inRanges, parseIpRange } from "./ip-range.ts";
import { jsonBody } from "./validation.ts";

/** The `instance_settings` key the network access choice is stored under (ADR-0045 §6). */
export const NETWORK_ACCESS_KEY = "network-access";

/** Where a server that keeps to its own computer listens. */
export const THIS_COMPUTER = "127.0.0.1";

/** What a refused change says; the settings screen shows it at `open`. */
export const NETWORK_ACCESS_FIXED = "Set by HOST in your configuration. Change it there.";

const LOOPBACK = ["127.0.0.0/8", "::1/128"].map((text) => parseIpRange(text) as IpRange);

export function isLoopback(address: string): boolean {
	return inRanges(address, LOOPBACK);
}

/** The network access choice: read by the API, and stored for the next start. */
export interface NetworkAccessSetting {
	current(): NetworkAccess;
	/** Stores `open` for the next start; what this process listens on doesn't change. */
	save(open: boolean): Promise<NetworkAccess>;
}

/** Where boot listens, and the setting the API offers, if this build offers one. */
export interface ListenAddress {
	/** `Bun.serve`'s `hostname`: absent is every interface, as Bun's default. */
	hostname: string | undefined;
	/** The server answers only on a loopback address, so the `Host` check applies. */
	loopbackOnly: boolean;
	networkAccess: NetworkAccessSetting | undefined;
}

/**
 * Decides the listen address from `HOST`, then the stored choice when the build offers network
 * access, then every interface. `HOST` is never written through: it is a way to listen elsewhere,
 * not a way back in. A stored row that doesn't parse reads as closed.
 */
export async function resolveListenAddress(
	db: OpenDatabase,
	{ offersNetworkAccess, host }: { offersNetworkAccess: boolean; host: string | undefined },
): Promise<ListenAddress> {
	let networkAccess: NetworkAccessSetting | undefined;
	let hostname = host;
	if (offersNetworkAccess) {
		const settings = authStore(db).instanceSettings;
		const stored = NetworkAccessChange.safeParse(await settings.get(NETWORK_ACCESS_KEY));
		const fixed = host !== undefined;
		const open = fixed ? !isLoopback(host) : stored.success && stored.data.open;
		hostname ??= open ? undefined : THIS_COMPUTER;
		let current: NetworkAccess = { open, listeningOpen: open, fixed };
		networkAccess = {
			current: () => current,
			async save(open) {
				await settings.put(NETWORK_ACCESS_KEY, { open } satisfies NetworkAccessChange);
				current = { ...current, open };
				return current;
			},
		};
	}
	return {
		hostname,
		loopbackOnly: hostname !== undefined && isLoopback(hostname),
		networkAccess,
	};
}

/** `GET` and `PUT /api/instance/network-access`: `null` and `404` when the build doesn't offer it. */
export function networkAccessRoutes(networkAccess: NetworkAccessSetting | undefined) {
	return new Hono<AppEnv>()
		.get("/", (c) => c.json(networkAccess?.current() ?? null))
		.put(
			"/",
			// Before the body is read, so a build that doesn't offer it answers the same to anything.
			(_, next) => (networkAccess ? next() : notFound("Network access")),
			jsonBody(NetworkAccessChange),
			async (c) => {
				if (!networkAccess) notFound("Network access");
				const { open } = c.req.valid("json");
				const current = networkAccess.current();
				if (current.fixed) {
					if (open === current.open) return c.json(current);
					return c.json({ issues: [{ path: ["open"], message: NETWORK_ACCESS_FIXED }] }, 422);
				}
				return c.json(await networkAccess.save(open));
			},
		);
}

import type { OpenDatabase } from "@ultrasonics/db";
import { authStore } from "@ultrasonics/db/auth-store";
import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "./app-env.ts";
import { letsIn } from "./auth-source-setting.ts";
import { displayAddress, isPrivateAddress } from "./ip-range.ts";
import type { Logger } from "./logger.ts";
import type { OperatorSettings } from "./operator-settings.ts";

export interface SessionOptions {
	db: OpenDatabase;
	operator: OperatorSettings;
	logger: Logger;
	now: () => number;
}

export const PROXY_REFUSAL_MESSAGE =
	"Sign in through the reverse proxy in front of ultrasonics; this request did not come through it";

/** Where the exposure warning sends an operator who wants a login. */
export const REVERSE_PROXY_PAGE = "https://xdgfx.github.io/ultrasonics/reverse-proxy";

/**
 * The one session middleware (ADR-0007 §3, ADR-0015). It always sets a `Session` or answers `401`;
 * nothing falls back to another source. The source is the request's own reading of the auth source
 * setting, so a saved change applies from the next request. Every source resolves to the install's
 * one account, read once here.
 */
export async function sessionMiddleware(
	options: SessionOptions,
): Promise<MiddlewareHandler<AppEnv>> {
	const accountId = await authStore(options.db).installAccount();
	const { logger } = options;
	const session = { accountId };
	/** Public addresses already warned about, once each per boot, so the log is not flooded. */
	const warned = new Set<string>();

	return async (c, next) => {
		const settings = c.var.authSource;
		if (settings.source === "bootstrapped") {
			const { address: source } = c.var.source;
			if (source !== undefined && !isPrivateAddress(source)) {
				const address = displayAddress(source);
				await options.operator.recordExposure({ at: options.now(), address });
				if (!warned.has(address)) {
					warned.add(address);
					logger.warn(
						`A request reached this bootstrapped install from the public address ${address}. Anyone who can reach it can use it; put a login in front: see ${REVERSE_PROXY_PAGE} if that is not what you want.`,
					);
				}
			}
		} else {
			const user = c.req.header(settings.proxyUserHeader);
			if (!letsIn(settings, c.var.source.address, user)) {
				return c.json({ message: PROXY_REFUSAL_MESSAGE }, 401);
			}
			// The proxy authorises; it does not identify (ADR-0015 §5). Logged for audit, never stored.
			logger.info(`proxy user "${user?.trim()}": ${c.req.method} ${c.req.path}`);
		}
		c.set("session", session);
		await next();
	};
}

import type { MiddlewareHandler } from "hono";

export const FOREIGN_HOST_MESSAGE = "ultrasonics only answers to this computer's own address.";

/** The names a browser on this computer reaches a loopback-only server by, with any port. */
const OWN_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;

/**
 * ADR-0045 §6: a server listening only on loopback refuses a request whose `Host` names anything
 * else, so a page whose own name resolves to `127.0.0.1` (DNS rebinding) can't drive it as
 * same-origin. Listening on every interface, nothing is refused for its `Host` (ADR-0015 §6's).
 */
export function hostCheck(loopbackOnly: boolean): MiddlewareHandler {
	return async (c, next) => {
		if (!loopbackOnly) return next();
		const host = c.req.header("Host") ?? new URL(c.req.url).host;
		if (!OWN_HOST.test(host.trim())) return c.text(FOREIGN_HOST_MESSAGE, 403);
		return next();
	};
}

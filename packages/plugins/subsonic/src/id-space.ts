import { createHash } from "node:crypto";

/**
 * The ID space of one Subsonic server (ADR-0023 §2). The API gives a server no identifier, so the
 * key is a hash of its address without the scheme, which also keeps the host name out of song
 * dicts (spec #256, decision 9).
 */
export function idSpace(serverUrl: string): string {
	const url = new URL(serverUrl);
	const port = url.port || (url.protocol === "https:" ? "443" : "80");
	const address = `${url.hostname}:${port}${url.pathname.replace(/\/+$/, "")}`;
	return `subsonic:${createHash("sha256").update(address).digest("hex").slice(0, 16)}`;
}

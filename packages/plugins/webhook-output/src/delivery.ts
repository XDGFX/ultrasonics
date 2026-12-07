import { createHmac, randomUUID } from "node:crypto";
import type {
	Log,
	OutputResult,
	Playlist,
	PlaylistResult,
	SongDict,
} from "@ultrasonics/plugin-sdk";
import type { SigningGrant } from "./signing-secret.ts";
import type { WebhookPayload } from "./webhook-payload.ts";

export interface DeliveryLimits {
	/** How long the receiver has to answer with a status. */
	timeoutMs: number;
	/** The largest body sent; past it, nothing is. */
	maxBodyBytes: number;
}

export interface Delivery {
	url: string;
	grant: SigningGrant;
	appletId: string;
	runId: string;
	limits: DeliveryLimits;
	log: Log;
}

const userAgent = "ultrasonics (+https://github.com/XDGFX/ultrasonics)";

/** `sha256=` and the lower-case hex HMAC-SHA256 of `body`, keyed by the secret's UTF-8 bytes. */
function signatureOf(body: Uint8Array, secret: string): string {
	return `sha256=${createHmac("sha256", Buffer.from(secret, "utf8")).update(body).digest("hex")}`;
}

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

/** A byte count as people read one: bytes, KiB or MiB. */
function sizeOf(bytes: number): string {
	if (bytes < 1024) return plural(bytes, "byte");
	const kib = bytes / 1024;
	if (kib < 1024) return `${Number(kib.toFixed(1))} KiB`;
	return `${Number((kib / 1024).toFixed(1))} MiB`;
}

/** A timeout as people read one: whole seconds where it is, milliseconds otherwise. */
const durationOf = (ms: number) =>
	ms % 1000 === 0 ? plural(ms / 1000, "second") : plural(ms, "millisecond");

/** Why `fetch` failed: Bun's error code where it gives one, without the address's path or query. */
function reasonOf(error: unknown, origin: string): string {
	const code = (error as { code?: unknown } | null)?.code;
	if (typeof code === "string" && code !== "") return code;
	const message = error instanceof Error ? error.message : String(error);
	// Cut whatever follows the origin, however `fetch` wrote the rest of the address.
	return message.replace(new RegExp(`${RegExp.escape(origin)}\\S*`, "g"), origin);
}

interface Sent {
	playlist: Playlist;
	position: number;
}

/** The same result for every sent playlist, since one request carries them all (ADR-0020 §3). */
function failedAll(sent: Sent[], code: string, message: string): PlaylistResult[] {
	return sent.map(({ position }) => ({ status: "failed", playlist: position, code, message }));
}

/** Posts `body` and gives the answer's status; throws when no status comes. */
async function post(
	delivery: Delivery,
	origin: string,
	body: Uint8Array,
	headers: Record<string, string>,
): Promise<number> {
	let response: Response;
	try {
		response = await fetch(delivery.url, {
			method: "POST",
			headers,
			body,
			redirect: "manual",
			signal: AbortSignal.timeout(delivery.limits.timeoutMs),
		});
	} catch (error) {
		if (error instanceof DOMException && error.name === "TimeoutError") {
			throw new Error(`${origin} didn't answer within ${durationOf(delivery.limits.timeoutMs)}.`);
		}
		throw new Error(`Couldn't reach ${origin} (${reasonOf(error, origin)}).`);
	}
	// The body is never read, so a large or slow one costs nothing and is never quoted.
	await response.body?.cancel().catch(() => {});
	return response.status;
}

/**
 * Sends every playlist with songs in one signed `POST` (spec #341, "The request"), and reports each
 * one by the receiver's answer. An empty playlist is skipped, and with none left nothing is sent.
 */
export async function deliver(songs: SongDict, delivery: Delivery): Promise<OutputResult> {
	const results: PlaylistResult[] = [];
	const sent: Sent[] = [];
	for (const [position, playlist] of songs.playlists.entries()) {
		if (playlist.songs.length > 0) sent.push({ playlist, position });
		else {
			results.push({
				status: "skipped",
				playlist: position,
				code: "empty",
				message: `Playlist "${playlist.name}" has no songs, so it wasn't sent.`,
			});
		}
	}
	const byPosition = (more: PlaylistResult[]): OutputResult => ({
		playlists: [...results, ...more].sort((a, b) => a.playlist - b.playlist),
	});
	if (sent.length === 0) return byPosition([]);

	const origin = new URL(delivery.url).origin;
	const payload: WebhookPayload = {
		version: 1,
		delivery: randomUUID(),
		sentAt: new Date().toISOString(),
		applet: { id: delivery.appletId },
		run: { id: delivery.runId },
		playlists: sent.map(({ playlist }) => playlist),
	};
	const body = new TextEncoder().encode(JSON.stringify(payload));
	if (body.byteLength > delivery.limits.maxBodyBytes) {
		const message = `The playlists come to ${sizeOf(body.byteLength)}, past the ${sizeOf(delivery.limits.maxBodyBytes)} limit, so nothing was sent to ${origin}.`;
		return byPosition(failedAll(sent, "too-large", message));
	}

	const status = await post(delivery, origin, body, {
		"Content-Type": "application/json",
		"User-Agent": userAgent,
		"X-Ultrasonics-Delivery": payload.delivery,
		"X-Ultrasonics-Signature-256": signatureOf(body, delivery.grant.signingSecret),
	});
	if (status >= 300 && status < 400) {
		const message = `${origin} answered with a redirect (${status}). Enter the address it redirects to.`;
		return byPosition(failedAll(sent, "redirected", message));
	}
	if (status < 200 || status >= 300) {
		return byPosition(failedAll(sent, "refused", `${origin} answered ${status}.`));
	}

	const songCount = sent.reduce((total, { playlist }) => total + playlist.songs.length, 0);
	delivery.log.info(
		`Sent ${plural(sent.length, "playlist")} (${plural(songCount, "song")}, ${sizeOf(body.byteLength)}) to ${origin}, which answered ${status}`,
	);
	return byPosition(
		sent.map(({ position }) => ({ status: "written", playlist: position, unmatched: [] })),
	);
}

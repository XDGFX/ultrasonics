import { AppleMusicError } from "./apple-music-error.ts";
import { linkOfPath, type PlaylistLink, pathOf } from "./playlist-link.ts";

/** A timeout is a network error like any other. */
export const defaultTimeoutMs = 30_000;

/** The largest page seen, 300 songs, was 1.7 MB after decompression. */
export const maxPageBytes = 8 * 1024 * 1024;

/** Apple redirects a stale slug or an unknown storefront once, so a renamed playlist costs two requests. */
const maxRedirects = 2;
const redirectStatuses = new Set([301, 302, 307, 308]);

export interface PageRequestOptions {
	/** The site's origin, such as `https://music.apple.com`. */
	siteBase: string;
	timeoutMs: number;
}

/**
 * The HTML of a playlist's public page, read with no credentials: one `GET`, and one more for each
 * redirect Apple answers with, up to two (spec #269, "Fetching the page"). No error message quotes
 * the page or a redirect's target, which are the answer's own content.
 */
export async function fetchPlaylistPage(
	link: PlaylistLink,
	options: PageRequestOptions,
): Promise<string> {
	const origin = new URL(options.siteBase).origin;
	let url = new URL(pathOf(link), origin);
	for (let redirects = 0; ; redirects += 1) {
		const where = `GET ${url.pathname}`;
		let response: Response;
		try {
			response = await fetch(url, {
				// The plugin says what it is. It does not pose as a browser, and it sends no cookie.
				headers: {
					"User-Agent": "ultrasonics (+https://github.com/XDGFX/ultrasonics)",
					Accept: "text/html",
				},
				// Followed by hand, so a redirect can't lead off the site or to another playlist.
				redirect: "manual",
				// The timeout covers the body too: it stops a page that stalls partway.
				signal: AbortSignal.timeout(options.timeoutMs),
			});
		} catch (error) {
			throw unreachable(where, error);
		}
		if (response.status === 200) {
			try {
				return await readCapped(response, where);
			} catch (error) {
				// A body cut off partway, by a reset or the timeout, is no answer at all.
				throw error instanceof AppleMusicError ? error : unreachable(where, error);
			}
		}
		await response.body?.cancel().catch(() => {});
		if (response.status === 404) {
			throw new AppleMusicError("unavailable", `Apple Music answered ${where} with HTTP 404`);
		}
		if (!redirectStatuses.has(response.status)) {
			throw new AppleMusicError(
				"service-error",
				`Apple Music answered ${where} with HTTP ${response.status}`,
			);
		}
		if (redirects >= maxRedirects) {
			throw new AppleMusicError(
				"service-error",
				`Apple Music redirected ${where} after ${maxRedirects} redirects already followed`,
			);
		}
		const next = redirectedTo(response.headers.get("Location"), url, link.id);
		if (!next) {
			throw new AppleMusicError(
				"service-error",
				`Apple Music redirected ${where} (HTTP ${response.status}) away from the playlist's page`,
			);
		}
		url = next;
	}
}

/**
 * Where a redirect leads, when that is the same playlist's page on the same origin. The address is
 * rebuilt from the parts its path names, so nothing else of the `Location` is requested.
 */
function redirectedTo(location: string | null, from: URL, playlistId: string): URL | undefined {
	if (location === null || !URL.canParse(location, from.href)) return undefined;
	const target = new URL(location, from);
	if (target.origin !== from.origin) return undefined;
	const link = linkOfPath(target.pathname);
	return link?.id === playlistId ? new URL(pathOf(link), from.origin) : undefined;
}

function unreachable(where: string, error: unknown): AppleMusicError {
	const reason = error instanceof Error ? error.message : String(error);
	return new AppleMusicError("unreachable", `Could not reach Apple Music (${where}): ${reason}`);
}

/** The body as text, failing once it passes `maxPageBytes` rather than reading on. */
async function readCapped(response: Response, where: string): Promise<string> {
	if (response.body === null) return "";
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let length = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		length += value.byteLength;
		if (length > maxPageBytes) {
			await reader.cancel().catch(() => {});
			throw new AppleMusicError(
				"service-error",
				`Apple Music answered ${where} with more than ${maxPageBytes / 1024 / 1024} MiB`,
			);
		}
		chunks.push(value);
	}
	return new TextDecoder().decode(Buffer.concat(chunks));
}

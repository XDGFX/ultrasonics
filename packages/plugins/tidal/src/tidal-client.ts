import type { Log, SongInput } from "@ultrasonics/plugin-sdk";
import { z } from "zod";
import { Included, includedIndex, mapTrack, TrackResource } from "./track.ts";

/** A timeout is a network error like any other. */
const timeoutMs = 30_000;

/**
 * A `429` is retried at most this often per request, and waited out at most this long per handler
 * call, input and output alike (spec #265, decision 11).
 */
export const rateLimit = {
	retriesPerRequest: 3,
	totalWaitMs: 900_000,
	/** The wait when `Retry-After` is absent or unreadable. */
	defaultWaitMs: 5_000,
} as const;

/** The most ISRCs one lookup may carry, as Tidal's document says. */
export const isrcsPerLookup = 20;

/**
 * Why a request failed. `invalid-credentials`: Tidal refused the token (401). `unreachable`: no
 * answer at all. `rate-limited`: a `429` past its bounds. `service-error`: any other refusal.
 */
export type TidalErrorCode =
	| "invalid-credentials"
	| "unreachable"
	| "rate-limited"
	| "service-error";

export class TidalError extends Error {
	constructor(
		readonly code: TidalErrorCode,
		message: string,
		readonly status?: number,
	) {
		super(message);
		this.name = "TidalError";
	}
}

export interface TidalClientOptions {
	/** The API base, such as `https://openapi.tidal.com/v2`. */
	apiBase: string;
	/** Asked before every request, so a run longer than a token's life never sends a stale one. */
	accessToken(): Promise<string>;
	log: Log;
	sleep(ms: number): Promise<void>;
}

/** A JSON:API page: its primary data, what it included, and where the next page starts. */
const Page = z.object({
	data: z.array(z.unknown()),
	included: z.array(z.unknown()).nullish(),
	links: z
		.object({
			next: z.string().nullish(),
			meta: z.object({ nextCursor: z.string().nullish() }).nullish(),
		})
		.nullish(),
});

/** Every page's primary data and included resources, in order. */
export interface Pages {
	data: unknown[];
	included: unknown[];
}

/** What an ISRC lookup came to: the songs found, or that Tidal won't let this app look up. */
export type IsrcLookup =
	| { available: true; songs: SongInput[] }
	| { available: false; status: number };

const IsrcAnswer = z.object({ data: z.array(z.unknown()), included: Included });

/** A `searchResults` resource, read for its `tracks` relationship only. */
const SearchResult = z.object({
	relationships: z
		.object({
			tracks: z
				.object({ data: z.array(z.object({ id: z.string(), type: z.string() })).nullish() })
				.nullish(),
		})
		.nullish(),
});
const SearchAnswer = z.object({
	data: z.array(SearchResult),
	included: Included,
});

/**
 * The Tidal API for one handler call. Requests are sequential; the token travels only in the
 * `Authorization` header and never follows a redirect, so no other host, URL, log line or error
 * carries it. The rate-limit budget is the call's.
 */
export class TidalClient {
	readonly #base: string;
	readonly #options: TidalClientOptions;
	#waitedMs = 0;

	constructor(options: TidalClientOptions) {
		this.#options = options;
		this.#base = options.apiBase.replace(/\/+$/, "");
	}

	/** One document, read as `schema`. */
	async get<T extends z.ZodType>(
		schema: T,
		path: string,
		query: Record<string, string> = {},
	): Promise<z.output<T>> {
		const body = await this.#json(path, query);
		const parsed = schema.safeParse(body);
		if (!parsed.success) {
			throw new TidalError("service-error", `Tidal answered GET ${path} in an unexpected shape`);
		}
		return parsed.data;
	}

	/**
	 * Every page of a collection, re-sending the same path and query with each page's cursor. The
	 * document doesn't say what `links.next` is relative to, so it is read for its cursor and never
	 * fetched (spec #265, decision 15).
	 */
	async all(path: string, query: Record<string, string> = {}): Promise<Pages> {
		const pages: Pages = { data: [], included: [] };
		let cursor: string | undefined;
		do {
			const page = await this.get(
				Page,
				path,
				cursor === undefined ? query : { ...query, "page[cursor]": cursor },
			);
			pages.data.push(...page.data);
			pages.included.push(...(page.included ?? []));
			cursor = nextCursor(page.links);
		} while (cursor !== undefined);
		return pages;
	}

	/**
	 * Looks up to {@link isrcsPerLookup} ISRCs at once. Tidal may refuse a user's token here, as a
	 * `403`, a `404` or an empty answer, and either answer must work (spec #265, decision 5): any
	 * `4xx` but a `401` or `429` reports the lookup unavailable, and the caller searches instead.
	 */
	async lookUpIsrcs(isrcs: readonly string[], countryCode: string): Promise<IsrcLookup> {
		if (isrcs.length > isrcsPerLookup) {
			throw new RangeError(`An ISRC lookup takes at most ${isrcsPerLookup} ISRCs`);
		}
		if (isrcs.length === 0) return { available: true, songs: [] };
		let body: unknown;
		try {
			body = await this.#json("/tracks", {
				"filter[isrc]": isrcs.join(","),
				countryCode,
				include: "artists,albums",
			});
		} catch (error) {
			if (error instanceof TidalError && error.status !== undefined && isRefusal(error.status)) {
				return { available: false, status: error.status };
			}
			throw error;
		}
		const parsed = IsrcAnswer.safeParse(body);
		if (!parsed.success) {
			throw new TidalError("service-error", "Tidal answered GET /tracks in an unexpected shape");
		}
		const index = includedIndex(parsed.data.included);
		const songs = parsed.data.data.flatMap((raw) => {
			const track = TrackResource.safeParse(raw);
			return track.success ? (mapTrack(track.data, index) ?? []) : [];
		});
		return { available: true, songs };
	}

	/**
	 * The tracks on the first page of a free-text search, in Tidal's order, as songs. Later pages
	 * are never read.
	 */
	async search(query: string, countryCode: string): Promise<SongInput[]> {
		const found = await this.get(SearchAnswer, "/searchResults", {
			"filter[query]": query,
			countryCode,
			include: "tracks.artists,tracks.albums",
		});
		const [result] = found.data;
		const index = includedIndex(found.included);
		return (result?.relationships?.tracks?.data ?? []).flatMap((ref) => {
			const track = TrackResource.safeParse(index.get(`${ref.type}:${ref.id}`));
			return track.success ? (mapTrack(track.data, index) ?? []) : [];
		});
	}

	/**
	 * Sends `body` as a JSON:API document and reads the answer as `schema`. Each write carries a
	 * fresh `Idempotency-Key`, the same on its `429` retries, so Tidal applies it at most once.
	 */
	async write<T extends z.ZodType>(
		method: "POST" | "DELETE",
		schema: T,
		path: string,
		body: unknown,
	): Promise<z.output<T>> {
		const where = `${method} ${path}`;
		const response = await this.#send(new URL(`${this.#base}${path}`), where, {
			method,
			body: JSON.stringify(body),
			headers: {
				"Content-Type": "application/vnd.api+json",
				"Idempotency-Key": crypto.randomUUID(),
			},
		});
		// The document promises a body, but a write that answers with none has still been taken.
		const empty = response.status === 204 || response.headers.get("Content-Length") === "0";
		const parsed = schema.safeParse(empty ? undefined : await readJson(response, where));
		if (!parsed.success) {
			throw new TidalError("service-error", `Tidal answered ${where} in an unexpected shape`);
		}
		return parsed.data;
	}

	async #json(path: string, query: Record<string, string>): Promise<unknown> {
		const url = new URL(`${this.#base}${path}`);
		for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
		const where = `GET ${path}`;
		return readJson(await this.#send(url, where), where);
	}

	async #send(
		url: URL,
		where: string,
		write?: { method: string; body: string; headers: Record<string, string> },
	): Promise<Response> {
		for (let retries = 0; ; retries += 1) {
			const token = await this.#options.accessToken();
			let response: Response;
			try {
				response = await fetch(url, {
					method: write?.method ?? "GET",
					headers: {
						...write?.headers,
						Accept: "application/vnd.api+json",
						Authorization: `Bearer ${token}`,
					},
					...(write ? { body: write.body } : {}),
					redirect: "manual",
					signal: AbortSignal.timeout(timeoutMs),
				});
			} catch (error) {
				const reason = error instanceof Error ? error.message : String(error);
				throw new TidalError(
					"unreachable",
					`Could not reach Tidal (${where}): ${reason.replaceAll(token, "[token]")}`,
				);
			}
			if (response.status === 429) {
				await response.body?.cancel();
				await this.#waitOut(response, retries, where);
				continue;
			}
			if (response.status >= 300 && response.status < 400) {
				await response.body?.cancel();
				throw new TidalError(
					"service-error",
					`Tidal redirected ${where} with HTTP ${response.status}, which ultrasonics doesn't follow`,
					response.status,
				);
			}
			if (response.status === 401) {
				await response.body?.cancel();
				throw new TidalError(
					"invalid-credentials",
					"Tidal refused the access token. Reconnect Tidal.",
					401,
				);
			}
			if (!response.ok) {
				await response.body?.cancel();
				throw new TidalError(
					"service-error",
					`Tidal answered ${where} with HTTP ${response.status}`,
					response.status,
				);
			}
			return response;
		}
	}

	async #waitOut(response: Response, retries: number, where: string): Promise<void> {
		if (retries >= rateLimit.retriesPerRequest) {
			throw new TidalError(
				"rate-limited",
				`Tidal kept rate-limiting ${where} after ${rateLimit.retriesPerRequest} retries`,
				429,
			);
		}
		const waitMs = retryAfterMs(response.headers.get("Retry-After"));
		if (this.#waitedMs + waitMs > rateLimit.totalWaitMs) {
			throw new TidalError(
				"rate-limited",
				`Tidal asked to wait ${waitMs / 1000} s on ${where}, past the ${rateLimit.totalWaitMs / 60_000} minutes allowed for rate limits`,
				429,
			);
		}
		this.#waitedMs += waitMs;
		this.#options.log.info(
			`Tidal is rate-limiting ${where}; waiting ${waitMs / 1000} s before retrying`,
		);
		await this.#options.sleep(waitMs);
	}
}

async function readJson(response: Response, where: string): Promise<unknown> {
	try {
		return await response.json();
	} catch {
		throw new TidalError("service-error", `Tidal answered ${where} with something other than JSON`);
	}
}

/** A refusal that turns the ISRC lookup off, rather than a bad token or a rate limit. */
const isRefusal = (status: number) =>
	status >= 400 && status < 500 && status !== 401 && status !== 429;

/** The cursor of the next page: `links.meta.nextCursor`, else `links.next`'s `page[cursor]`. */
function nextCursor(links: z.output<typeof Page>["links"]): string | undefined {
	const fromMeta = links?.meta?.nextCursor;
	if (fromMeta) return fromMeta;
	if (!links?.next) return undefined;
	// Parsed against a placeholder only to read its query: the link itself is never requested.
	const next = new URL(links.next, "https://placeholder.invalid");
	return next.searchParams.get("page[cursor]") || undefined;
}

/** `Retry-After` in seconds; the default wait when it is absent or not a number of seconds. */
function retryAfterMs(header: string | null): number {
	const seconds = Number(header);
	return header !== null && header.trim() !== "" && Number.isFinite(seconds) && seconds >= 0
		? Math.ceil(seconds * 1000)
		: rateLimit.defaultWaitMs;
}

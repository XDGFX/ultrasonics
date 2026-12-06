import type { Log } from "@ultrasonics/plugin-sdk";
import { z } from "zod";

/** A timeout is a network error like any other (spec #259, "Errors"). */
const timeoutMs = 30_000;

/** The most ids one `?id=` call takes, and the most items one page gives. */
export const maxResults = 50;

/**
 * A rate limit is retried at most this often per request, and waited out at most this long per
 * run, as the Spotify input's are (spec #259, decision 13). Google documents no `Retry-After` for
 * `rateLimitExceeded`, so without one the waits are these, in turn.
 */
export const rateLimit = {
	retriesPerRequest: 3,
	totalWaitMs: 120_000,
	waitsMs: [1_000, 2_000, 4_000],
} as const;

/** The `403` reasons Google documents for a rate limit, per project and per user. */
const rateLimitReasons = new Set<string | undefined>([
	"rateLimitExceeded",
	"userRateLimitExceeded",
]);

/** What a used-up quota fails the run with (spec #259, decision 12). */
export const quotaMessage =
	"Your Google Cloud project has used its YouTube quota for today. It resets at midnight Pacific time.";

/**
 * Why a request failed. `invalid-credentials`: Google refused the token (401). `unreachable`: no
 * answer at all. `quota`: the project's daily quota is used up. `rate-limited`: a rate limit past
 * the retry bounds. `service-error`: any other refusal, whose `reason` is Google's first.
 */
export type YouTubeErrorCode =
	| "invalid-credentials"
	| "unreachable"
	| "quota"
	| "rate-limited"
	| "service-error";

/**
 * Which daily allowance a request draws on: `search` for `search.list`, which has its own 100 calls
 * a day, and `units` for every other call (spec #262, "The client").
 */
export type QuotaBucket = "search" | "units";

export class YouTubeError extends Error {
	constructor(
		readonly code: YouTubeErrorCode,
		message: string,
		readonly status?: number,
		readonly reason?: string,
		/** Set on a `quota` error only. */
		readonly bucket?: QuotaBucket,
	) {
		super(message);
		this.name = "YouTubeError";
	}
}

export interface YouTubeClientOptions {
	/** The Data API base, such as `https://www.googleapis.com/youtube/v3`. */
	apiBase: string;
	/** Asked before every request, so a run longer than a token's life never sends a stale one. */
	accessToken(): Promise<string>;
	log: Log;
	sleep(ms: number): Promise<void>;
}

const Page = z.object({
	items: z.array(z.unknown()).nullish(),
	nextPageToken: z.string().nullish(),
});

/** Google's error body: `{ error: { code, errors: [{ reason }] } }`. */
const ErrorBody = z.object({
	error: z.object({ errors: z.array(z.object({ reason: z.string().nullish() })).nullish() }),
});

/**
 * The YouTube Data API v3 for one run. The token travels only in the `Authorization` header, so no
 * request URL, log line or error carries it. The rate-limit allowance is the run's.
 */
export class YouTubeClient {
	readonly #base: string;
	readonly #options: YouTubeClientOptions;
	#waitedMs = 0;

	constructor(options: YouTubeClientOptions) {
		this.#options = options;
		this.#base = options.apiBase.replace(/\/+$/, "");
	}

	/** One answer, read as `schema`. */
	async get<T extends z.ZodType>(
		schema: T,
		path: string,
		query: Record<string, string>,
	): Promise<z.output<T>> {
		return this.#json(schema, "GET", path, query);
	}

	/** Sends `body` as JSON, and reads the answer as `schema`. */
	async post<T extends z.ZodType>(
		schema: T,
		path: string,
		query: Record<string, string>,
		body: unknown,
	): Promise<z.output<T>> {
		return this.#json(schema, "POST", path, query, body);
	}

	/** Deletes, expecting no body back. */
	async delete(path: string, query: Record<string, string>): Promise<void> {
		const response = await this.#send("DELETE", this.#url(path, query), `DELETE ${path}`, path);
		await response.body?.cancel();
	}

	#url(path: string, query: Record<string, string>): URL {
		const url = new URL(`${this.#base}${path}`);
		for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
		return url;
	}

	async #json<T extends z.ZodType>(
		schema: T,
		method: "GET" | "POST",
		path: string,
		query: Record<string, string>,
		payload?: unknown,
	): Promise<z.output<T>> {
		const where = `${method} ${path}`;
		const response = await this.#send(method, this.#url(path, query), where, path, payload);
		let body: unknown;
		try {
			body = await response.json();
		} catch (error) {
			// The timeout covers the body too, and a timeout is a network error.
			if (
				error instanceof Error &&
				(error.name === "TimeoutError" || error.name === "AbortError")
			) {
				throw new YouTubeError("unreachable", `YouTube stopped answering ${where}`);
			}
			throw new YouTubeError(
				"service-error",
				`YouTube answered ${where} with something other than JSON`,
			);
		}
		const parsed = schema.safeParse(body);
		if (!parsed.success) {
			throw new YouTubeError("service-error", `YouTube answered ${where} in an unexpected shape`);
		}
		return parsed.data;
	}

	/** Every item of a list, page by page, following `nextPageToken`. */
	async all(path: string, query: Record<string, string>): Promise<unknown[]> {
		const items: unknown[] = [];
		const seen = new Set<string>();
		let pageToken: string | undefined;
		do {
			const page = await this.get(Page, path, {
				...query,
				maxResults: String(maxResults),
				...(pageToken ? { pageToken } : {}),
			});
			items.push(...(page.items ?? []));
			pageToken = page.nextPageToken ?? undefined;
			if (pageToken !== undefined && seen.has(pageToken)) {
				throw new YouTubeError("service-error", `YouTube paged GET ${path} back to a page it gave`);
			}
			if (pageToken !== undefined) seen.add(pageToken);
		} while (pageToken);
		return items;
	}

	async #send(
		method: "GET" | "POST" | "DELETE",
		url: URL,
		where: string,
		path: string,
		payload?: unknown,
	): Promise<Response> {
		const json: Record<string, string> =
			payload === undefined ? {} : { "Content-Type": "application/json" };
		for (let retries = 0; ; retries += 1) {
			const token = await this.#options.accessToken();
			let response: Response;
			try {
				response = await fetch(url, {
					method,
					headers: { Accept: "application/json", Authorization: `Bearer ${token}`, ...json },
					...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
					signal: AbortSignal.timeout(timeoutMs),
				});
			} catch (error) {
				const reason = error instanceof Error ? error.message : String(error);
				throw new YouTubeError(
					"unreachable",
					`Could not reach YouTube (${where}): ${reason.replaceAll(token, "[token]")}`,
				);
			}
			if (response.ok) return response;
			const reason = await reasonOf(response);
			if (response.status === 401) {
				throw new YouTubeError(
					"invalid-credentials",
					"Google refused the access token. Reconnect YouTube.",
					401,
					reason,
				);
			}
			if (response.status === 403 && reason?.toLowerCase().includes("quota")) {
				const bucket = path === "/search" ? "search" : "units";
				throw new YouTubeError("quota", quotaMessage, 403, reason, bucket);
			}
			if (response.status === 429 || (response.status === 403 && rateLimitReasons.has(reason))) {
				await this.#waitOut(response, retries, where);
				continue;
			}
			const because = reason ? ` (${reason})` : "";
			throw new YouTubeError(
				"service-error",
				`YouTube answered ${where} with HTTP ${response.status}${because}`,
				response.status,
				reason,
			);
		}
	}

	/** Waits out a rate limit, or throws when that would pass either bound. */
	async #waitOut(response: Response, retries: number, where: string): Promise<void> {
		if (retries >= rateLimit.retriesPerRequest) {
			throw new YouTubeError(
				"rate-limited",
				`YouTube kept rate-limiting ${where} after ${rateLimit.retriesPerRequest} retries`,
				response.status,
			);
		}
		const waitMs =
			retryAfterMs(response.headers.get("Retry-After")) ??
			rateLimit.waitsMs[retries] ??
			rateLimit.totalWaitMs;
		if (this.#waitedMs + waitMs > rateLimit.totalWaitMs) {
			throw new YouTubeError(
				"rate-limited",
				`YouTube asked to wait ${waitMs / 1000} s on ${where}, past this run's ${rateLimit.totalWaitMs / 1000} s allowance for rate limits`,
				response.status,
			);
		}
		this.#waitedMs += waitMs;
		this.#options.log.info(
			`YouTube is rate-limiting ${where}; waiting ${waitMs / 1000} s before retrying`,
		);
		await this.#options.sleep(waitMs);
	}
}

/** Google's first error reason, or `undefined` when the body has none. Consumes the body. */
async function reasonOf(response: Response): Promise<string | undefined> {
	const body = await response.json().catch(() => undefined);
	return ErrorBody.safeParse(body).data?.error.errors?.[0]?.reason ?? undefined;
}

/** `Retry-After` in seconds, or `undefined` when it is absent or not a number. */
function retryAfterMs(header: string | null): number | undefined {
	const seconds = Number(header);
	return header !== null && header.trim() !== "" && Number.isFinite(seconds) && seconds >= 0
		? Math.ceil(seconds * 1000)
		: undefined;
}

// An in-process YouTube Data API v3 that replays `fixtures/` and records every request it receives.
// Code, so it lives outside `test/fixtures`, where the type-check would not see it.
import { join } from "node:path";
import { z } from "zod";

const fixtures = join(import.meta.dir, "fixtures");

/** The access token the fake accepts; any other is refused with Google's 401. */
export const fakeToken = "ya29.fake-google-access-token-c0ffee";

/** Playlist ids the fixtures hold. */
export const playlistIds = {
	focus: "PLa1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6",
	roadTrip: "PLb2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7",
	gym: "PLc3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8",
	/** Another channel's public playlist, which `mine=true` doesn't list. */
	saved: "PLd4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9",
	/** A YouTube Music album, as a `music.youtube.com` link names it. */
	album: "OLAK5uy_kAbCdEfGhIjKlMnOpQrStUvWxYz012345",
	/** Listed, but its items answer 403 `playlistItemsNotAccessible`. */
	forbidden: "PLe5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0",
	/** Listed, but its items answer 404 `playlistNotFound`, as one deleted between the two calls. */
	gone: "PLf6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1",
	/** Never returned by `playlists.list`, as a private or deleted playlist isn't. */
	unknown: "PL0000000000000000000000000000dead",
	/** Holds `bulkSize` generated art tracks. */
	bulk: "PL1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d",
	liked: "LL",
} as const;

/** How many videos the bulk playlist holds. */
export const bulkSize = 120;

/** The most results one page or one `videos.list` call gives, as Google documents for each. */
export const maxResults = 50;

/** A well-formed video id `playlistItems.insert` answers `404 videoNotFound` for. */
export const goneVideoId = "GoneVideo01";

export interface RecordedRequest {
	method: string;
	/** The path and query string, exactly as received. */
	url: string;
	path: string;
	query: URLSearchParams;
	headers: Headers;
	/** The JSON body of a write, when it had one. */
	body?: unknown;
}

/**
 * What the fake's project has left of the day: `searches` for `search.list`, and `units` for every
 * other call at Google's costs. A call that would pass its bucket answers `403 quotaExceeded` and
 * spends nothing. A test raises them again to start the next Pacific day.
 */
export interface FakeQuota {
	searches: number;
	units: number;
}

/** The most results one `search.list` call gives. */
export const maxSearchResults = 50;

/** A query's words as the fake's search compares them: lower-cased letters and digits. */
const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** Answers one request, or `undefined` to fall through to the fixtures. */
export type Route = (request: RecordedRequest) => Response | undefined;

export interface FakeYouTube {
	/** The API base, as `createYouTubePlugin({ apiBase })` takes it. */
	apiBase: string;
	requests: RecordedRequest[];
	quota: FakeQuota;
	/** The ids of the playlists `playlists.insert` made, in order. */
	inserted: string[];
	/** The video ids a playlist holds, in order, or `undefined` when there is no such playlist. */
	videosIn(playlistId: string): string[] | undefined;
	/** Adds a playlist the user owns, holding `videoIds`, and answers its id. */
	addPlaylist(title: string, videoIds?: string[]): string;
	/** Deletes a playlist, as the user might on YouTube between runs. */
	deletePlaylist(playlistId: string): void;
	stop(): Promise<void>;
}

/** A fixture read synchronously and copied, so no test changes another's. */
function seed<T>(name: string): T {
	return structuredClone(require(join(fixtures, name))) as T;
}

type ErrorName =
	| "authError"
	| "quotaExceeded"
	| "rateLimitExceeded"
	| "tooManyRequests"
	| "accessNotConfigured"
	| "playlistItemsNotAccessible"
	| "playlistNotFound"
	| "channelNotFound"
	| "tooManyIds"
	| "videoNotFound"
	| "videoAlreadyInPlaylist"
	| "playlistContainsMaximumNumberOfVideos"
	| "playlistItemNotFound"
	| "backendError";

/** Google's error answer from `errors.json`, with its documented status. */
export function googleError(name: ErrorName, headers: Record<string, string> = {}): Response {
	const body = seed<Record<ErrorName, { error: { code: number } }>>("errors.json")[name];
	return Response.json(body, { status: body.error.code, headers });
}

interface Resource {
	id: string;
}

/** One page of `all`, `pageSize` at a time, by an opaque `pageToken`, as Google pages a list. */
function page(all: unknown[], query: URLSearchParams, pageSize: number, kind: string): Response {
	const token = query.get("pageToken");
	const offset = token === null ? 0 : Number(/^p(\d+)$/.exec(token)?.[1] ?? Number.NaN);
	if (!Number.isInteger(offset)) return googleError("tooManyIds");
	const asked = Number(query.get("maxResults") ?? 5);
	const size = Math.min(asked, maxResults, pageSize);
	const end = offset + size;
	return Response.json({
		kind,
		etag: "fakeEtag",
		...(end < all.length ? { nextPageToken: `p${end}` } : {}),
		...(offset > 0 ? { prevPageToken: `p${Math.max(0, offset - size)}` } : {}),
		pageInfo: { totalResults: all.length, resultsPerPage: size },
		items: all.slice(offset, end),
	});
}

/** The bulk playlist's items and videos, made from the documented shapes. */
function bulk() {
	const videoIds = Array.from(
		{ length: bulkSize },
		(_, i) => `Bulk${String(i + 1).padStart(7, "0")}`,
	);
	const items = videoIds.map((videoId, position) => ({
		kind: "youtube#playlistItem",
		etag: "bulkEtag",
		id: `bulkItem${position}`,
		snippet: {
			publishedAt: "2022-01-01T00:00:00Z",
			title: `Bulk song ${position + 1}`,
			playlistId: playlistIds.bulk,
			position,
			resourceId: { kind: "youtube#video", videoId },
			videoOwnerChannelTitle: "Bulk Band - Topic",
		},
		contentDetails: { videoId },
	}));
	const videos = videoIds.map((id, index) => ({
		kind: "youtube#video",
		etag: "bulkEtag",
		id,
		snippet: {
			title: `Bulk song ${index + 1}`,
			description: "",
			channelTitle: "Bulk Band - Topic",
			categoryId: "10",
			liveBroadcastContent: "none",
		},
		contentDetails: { duration: "PT3M" },
	}));
	return { items, videos };
}

/** Google's cost of a call that isn't a search: 50 for a write, 1 for a read. */
const unitsFor = (request: RecordedRequest) => (request.method === "GET" ? 1 : 50);

interface SearchableVideo {
	id: string;
	snippet: { title: string; channelTitle: string };
}

interface Item {
	id: string;
	contentDetails: { videoId: string };
}

const PlaylistInsert = z.object({
	snippet: z.object({ title: z.string().min(1), description: z.string().optional() }),
	status: z.object({ privacyStatus: z.enum(["private", "unlisted", "public"]) }),
});
const ItemInsert = z.object({
	snippet: z.object({
		playlistId: z.string(),
		resourceId: z.object({ kind: z.literal("youtube#video"), videoId: z.string() }),
	}),
});

function library(pageSize: number) {
	const channels = seed<{ items: unknown[] }>("channels-mine.json");
	const mine = seed<{ items: Resource[] }>("playlists-mine.json").items;
	const others = seed<{ items: Resource[] }>("playlists-others.json").items;
	const items = seed<Record<string, Item[]>>("playlist-items.json");
	const generated = bulk();
	items[playlistIds.bulk] = generated.items;
	const videos = [...seed<{ items: Resource[] }>("videos.json").items, ...generated.videos];
	let created = 0;
	const inserted: string[] = [];

	const addPlaylist = (snippet: { title: string; description?: string }, held: string[]) => {
		created += 1;
		const id = `PLnew${String(created).padStart(29, "0")}`;
		mine.push({
			kind: "youtube#playlist",
			etag: "fakeEtag",
			id,
			snippet: { channelId: "UCq1w2e3r4t5y6u7i8o9p0aZ", channelTitle: "Cal", ...snippet },
		} as Resource);
		items[id] = [];
		for (const videoId of held) insertItem(id, videoId);
		return id;
	};
	const insertItem = (playlistId: string, videoId: string): Item => {
		created += 1;
		const item = { id: `UExitem${created}`, contentDetails: { videoId } };
		items[playlistId]?.push(item);
		return item;
	};

	/** The three writes the output makes, as Google documents their answers. */
	const write = (request: RecordedRequest): Response => {
		const { path, query } = request;
		if (request.method === "POST" && path === "/playlists") {
			if (query.get("part") !== "snippet,status") return googleError("tooManyIds");
			const body = PlaylistInsert.safeParse(request.body);
			if (!body.success) return googleError("tooManyIds");
			const id = addPlaylist(body.data.snippet, []);
			inserted.push(id);
			return Response.json({ kind: "youtube#playlist", id, snippet: body.data.snippet });
		}
		if (request.method === "POST" && path === "/playlistItems") {
			const body = ItemInsert.safeParse(request.body);
			if (query.get("part") !== "snippet" || !body.success) return googleError("tooManyIds");
			const { playlistId, resourceId } = body.data.snippet;
			if (items[playlistId] === undefined) return googleError("playlistNotFound");
			if (resourceId.videoId === goneVideoId) return googleError("videoNotFound");
			const item = insertItem(playlistId, resourceId.videoId);
			return Response.json({ kind: "youtube#playlistItem", ...item });
		}
		if (request.method === "DELETE" && path === "/playlistItems") {
			const id = query.get("id");
			for (const held of Object.values(items)) {
				const at = held.findIndex((item) => item.id === id);
				if (at >= 0) {
					held.splice(at, 1);
					return new Response(null, { status: 204 });
				}
			}
			return googleError("playlistItemNotFound");
		}
		return googleError("playlistNotFound");
	};

	/**
	 * `search.list` over the fake's videos: those whose title and channel hold every word of `q`,
	 * in catalogue order, as `searchResult`s, which carry no length.
	 */
	const search = (query: URLSearchParams): Response => {
		const asked = Number(query.get("maxResults") ?? 5);
		if (query.get("type") !== "video" || !(asked >= 0 && asked <= maxSearchResults)) {
			return googleError("tooManyIds");
		}
		const wanted = words(query.get("q") ?? "");
		const found = (videos as SearchableVideo[]).filter((video) => {
			const held = new Set(words(`${video.snippet.title} ${video.snippet.channelTitle}`));
			return wanted.length > 0 && wanted.every((word) => held.has(word));
		});
		return Response.json({
			kind: "youtube#searchListResponse",
			etag: "fakeEtag",
			regionCode: "GB",
			pageInfo: { totalResults: found.length, resultsPerPage: asked },
			items: found.slice(0, asked).map((video) => ({
				kind: "youtube#searchResult",
				etag: "fakeEtag",
				id: { kind: "youtube#video", videoId: video.id },
				snippet: { title: video.snippet.title, channelTitle: video.snippet.channelTitle },
			})),
		});
	};

	const answer = (request: RecordedRequest): Response => {
		const { path, query } = request;
		if (request.method !== "GET") return write(request);
		if (path === "/channels" && query.get("mine") === "true") {
			return Response.json({ kind: "youtube#channelListResponse", ...channels });
		}
		if (path === "/playlists" && query.get("mine") === "true") {
			return page(mine, query, pageSize, "youtube#playlistListResponse");
		}
		if (path === "/playlists" && query.has("id")) {
			const ids = (query.get("id") ?? "").split(",");
			if (ids.length > maxResults) return googleError("tooManyIds");
			// Google doesn't promise the order asked for, so the fake answers backwards.
			const found = [...mine, ...others].filter((p) => ids.includes(p.id)).reverse();
			return page(found, query, pageSize, "youtube#playlistListResponse");
		}
		if (path === "/playlistItems") {
			const id = query.get("playlistId") ?? "";
			if (id === playlistIds.forbidden) return googleError("playlistItemsNotAccessible");
			const held = items[id];
			if (!held) return googleError("playlistNotFound");
			return page(held, query, pageSize, "youtube#playlistItemListResponse");
		}
		if (path === "/search") return search(query);
		if (path === "/videos") {
			const ids = (query.get("id") ?? "").split(",");
			if (ids.length > maxResults) return googleError("tooManyIds");
			const found = ids.flatMap((id) => videos.filter((video) => video.id === id));
			return Response.json({
				kind: "youtube#videoListResponse",
				etag: "fakeEtag",
				pageInfo: { totalResults: found.length, resultsPerPage: found.length },
				items: found,
			});
		}
		return googleError("playlistNotFound");
	};

	return {
		answer,
		inserted,
		videosIn: (playlistId: string) => items[playlistId]?.map((item) => item.contentDetails.videoId),
		addPlaylist: (title: string, videoIds: string[] = []) => addPlaylist({ title }, videoIds),
		deletePlaylist(playlistId: string) {
			delete items[playlistId];
			const at = mine.findIndex((playlist) => playlist.id === playlistId);
			if (at >= 0) mine.splice(at, 1);
		},
	};
}

/**
 * Starts the fake on a free local port. `routes` are tried in order before the fixtures. Lists page
 * at most `pageSize` at a time, and never more than Google's 50. The quota is unlimited until a
 * test lowers it.
 */
export function startFakeYouTube(routes: Route[] = [], pageSize = maxResults): FakeYouTube {
	const requests: RecordedRequest[] = [];
	const quota: FakeQuota = { searches: Number.POSITIVE_INFINITY, units: Number.POSITIVE_INFINITY };
	const { answer, ...state } = library(pageSize);
	const server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		async fetch(raw) {
			const url = new URL(raw.url);
			const text = raw.method === "GET" ? "" : await raw.text();
			const request: RecordedRequest = {
				method: raw.method,
				url: `${url.pathname}${url.search}`,
				path: url.pathname.replace(/^\/youtube\/v3/, ""),
				query: url.searchParams,
				headers: raw.headers,
				...(text === "" ? {} : { body: JSON.parse(text) }),
			};
			requests.push(request);
			for (const route of routes) {
				const response = route(request);
				if (response) return response;
			}
			if (raw.headers.get("Authorization") !== `Bearer ${fakeToken}`) {
				return googleError("authError");
			}
			if (request.path === "/search") {
				if (quota.searches < 1) return googleError("quotaExceeded");
				quota.searches -= 1;
				return answer(request);
			}
			const cost = unitsFor(request);
			if (cost > quota.units) return googleError("quotaExceeded");
			quota.units -= cost;
			return answer(request);
		},
	});
	return {
		apiBase: `${server.url.origin}/youtube/v3`,
		requests,
		quota,
		...state,
		stop: () => server.stop(true),
	};
}

/** Answers `path` with `response` while `when` holds, leaving every other request alone. */
export function on(
	path: string,
	response: () => Response,
	when: (request: RecordedRequest) => boolean = () => true,
): Route {
	return (request) => (request.path === path && when(request) ? response() : undefined);
}

/** Answers `path` with `response` the first `count` times it is asked, then falls through. */
export function times(count: number, path: string, response: () => Response): Route {
	let left = count;
	const route = on(path, response);
	return (request) => {
		if (left <= 0) return undefined;
		const answered = route(request);
		if (answered) left -= 1;
		return answered;
	};
}

/** A URL nothing listens on: the fake, started and stopped. */
export async function unreachableApiBase(): Promise<string> {
	const fake = startFakeYouTube();
	await fake.stop();
	return fake.apiBase;
}

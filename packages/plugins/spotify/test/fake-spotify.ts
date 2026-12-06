// An in-process Spotify Web API that replays `fixtures/`, takes playlist writes and records every
// request it receives. Code, so it lives outside `test/fixtures`, where the type-check would not
// see it.
import { join } from "node:path";

const fixtures = join(import.meta.dir, "fixtures");

/** The access token the fake accepts; any other is refused with Spotify's 401. */
export const fakeToken = "BQfake-spotify-access-token-c0ffee";

/** Playlist ids the fixtures hold, each 22 base-62 characters as Spotify's are. */
export const playlistIds = {
	focus: "1AbCdEfGhIjKlMnOpQrStU",
	roadTrip: "2BcDeFgHiJkLmNoPqRsTuV",
	sharedMix: "3CdEfGhIjKlMnOpQrStUvW",
	gym: "5EfGhIjKlMnOpQrStUvWxY",
	/** Answers 403, as a playlist the user only follows does in development mode. */
	forbidden: "6FgHiJkLmNoPqRsTuVwXyZ",
	/** Answers 404, as a deleted playlist does. */
	missing: "7GhIjKlMnOpQrStUvWxYz0",
} as const;

/** A well-formed track id Spotify no longer knows: any add or replace naming it answers 400. */
export const removedTrackId = "0RemovedFromSpotify000";

/** The most results one search may ask for; a larger `limit` answers 400. */
export const searchLimit = 10;

/** The most URIs one add or replace may carry; more answers 400. */
export const urisPerWrite = 100;

const details: Record<string, string> = {
	[playlistIds.focus]: "playlist-focus.json",
	[playlistIds.roadTrip]: "playlist-roadtrip.json",
};

const items: Record<string, string> = {
	[playlistIds.focus]: "playlist-focus-items.json",
	[playlistIds.roadTrip]: "playlist-roadtrip-items.json",
	[playlistIds.sharedMix]: "playlist-shared-mix-items.json",
};

export interface RecordedRequest {
	method: string;
	/** The path and query string, exactly as received. */
	url: string;
	path: string;
	query: URLSearchParams;
	headers: Headers;
	/** The JSON body, or `undefined` when the request carried none. */
	body: unknown;
}

/** Answers one request, or `undefined` to fall through to the recorded fixtures. */
export type Route = (request: RecordedRequest) => Response | undefined;

/** A playlist the fake created, as the create request asked for it. */
export interface CreatedPlaylist {
	id: string;
	name: string;
	public: boolean;
	description: string | null;
}

export interface FakeSpotify {
	/** The Web API base, as `createSpotifyPlugin({ apiBase })` takes it. */
	apiBase: string;
	requests: RecordedRequest[];
	/** The track ids the playlist `id` holds now, in order: none for one it doesn't hold. */
	playlist(id: string): string[];
	/** The playlists the fake has created, in order. */
	created(): CreatedPlaylist[];
	/** Deletes the playlist `id` as a user would in Spotify: it leaves their playlists. */
	deletePlaylist(id: string): void;
	stop(): Promise<void>;
}

export async function fixture(name: string): Promise<unknown> {
	return Bun.file(join(fixtures, name)).json();
}

async function errorResponse(status: 401 | 403 | 404 | 429): Promise<Response> {
	const file = {
		401: "error-401.json",
		403: "error-403-user-not-registered.json",
		429: "error-429.json",
	}[status as 401 | 403 | 429];
	const body = file ? await fixture(file) : { error: { status, message: "Resource not found" } };
	return Response.json(body, { status });
}

/** Spotify's 400, in its regular error shape. */
function badRequest(message: string): Response {
	return Response.json({ error: { status: 400, message } }, { status: 400 });
}

/**
 * A Spotify paging object over `all`, `pageSize` at a time, whatever `limit` asked for, so a short
 * fixture still spans several pages. `next` is absolute, as Spotify's is.
 */
function page(all: unknown[], request: RecordedRequest, base: string, pageSize: number): Response {
	const offset = Number(request.query.get("offset") ?? 0);
	const limit = Math.min(Number(request.query.get("limit") ?? 20), pageSize);
	const next = new URL(request.path.replace(/^\//, ""), base);
	for (const [key, value] of request.query) next.searchParams.set(key, value);
	next.searchParams.set("offset", String(offset + limit));
	return Response.json({
		items: all.slice(offset, offset + limit),
		limit,
		offset,
		total: all.length,
		next: offset + limit < all.length ? next.href : null,
	});
}

/** A fixture read synchronously and copied, so each fake changes only its own. */
function seed<T>(name: string): T {
	return structuredClone(require(join(fixtures, name))) as T;
}

interface Track {
	id: string;
	uri: string;
	name: string;
	artists: { name: string }[];
	external_ids: { isrc?: string };
}

interface Entry {
	item?: { id?: string | null } | null;
	track?: { id?: string | null } | null;
}

interface ListedPlaylist {
	id: string;
	name: string;
	description: string | null;
	public?: boolean;
	collaborative: boolean;
	owner: { id: string };
}

type SearchField = "isrc" | "track" | "artist";

/** A search query's field filters; each value runs to the next filter, as Spotify reads it. */
function filtersOf(q: string): Partial<Record<SearchField, string>> {
	const filters: Partial<Record<SearchField, string>> = {};
	const marks = [...q.matchAll(/(?:^|\s)(isrc|track|artist):/g)];
	for (const [index, mark] of marks.entries()) {
		const end = marks[index + 1]?.index ?? q.length;
		filters[mark[1] as SearchField] = q.slice(mark.index + mark[0].length, end).trim();
	}
	return filters;
}

/** Whether every word of `wanted` is a word of `text`, whatever the case. ' differs from ’. */
function holdsWords(text: string, wanted: string): boolean {
	const words = (value: string) =>
		value
			.toLowerCase()
			.split(/[^\p{L}\p{N}']+/u)
			.filter((word) => word !== "");
	const held = new Set(words(text));
	return words(wanted).every((word) => held.has(word));
}

/**
 * The user's library and a small catalogue, both live: `me-playlists.json` and the items fixtures
 * to begin with, then whatever was created, added and replaced since.
 */
function library() {
	const me = seed<{ id: string }>("me.json");
	const listed = seed<{ items: ListedPlaylist[] }>("me-playlists.json").items;
	const catalogue = seed<{ tracks: Track[] }>("catalogue.json").tracks;
	const held = new Map<string, Entry[]>(
		Object.entries(items).map(([id, name]) => [id, seed<{ items: Entry[] }>(name).items]),
	);
	const created: CreatedPlaylist[] = [];

	/** `POST /me/playlists`: a private or public playlist of the user's own, holding nothing. */
	function create(body: unknown): Response {
		const asked = (body ?? {}) as { name?: unknown; public?: unknown; description?: unknown };
		if (typeof asked.name !== "string" || asked.name === "") {
			return badRequest("Missing required field: name");
		}
		const playlist: CreatedPlaylist = {
			id: `Created${String(created.length + 1).padStart(15, "0")}`,
			name: asked.name,
			// Spotify makes a playlist public unless told otherwise.
			public: asked.public !== false,
			description: typeof asked.description === "string" ? asked.description : null,
		};
		created.push(playlist);
		listed.push({ ...playlist, collaborative: false, owner: { id: me.id } });
		held.set(playlist.id, []);
		return Response.json(
			{
				...seed<Record<string, unknown>>("playlist-created.json"),
				...playlist,
				uri: `spotify:playlist:${playlist.id}`,
			},
			{ status: 201 },
		);
	}

	/** An add (`POST`) or a replace (`PUT`) of a playlist's items, which only its owner or a collaborator may make. */
	async function write(method: "POST" | "PUT", id: string, body: unknown): Promise<Response> {
		const target = listed.find((playlist) => playlist.id === id);
		if (!target) return errorResponse(404);
		if (target.owner.id !== me.id && !target.collaborative) return errorResponse(403);
		const uris = (body as { uris?: unknown } | undefined)?.uris;
		if (!Array.isArray(uris) || uris.length > urisPerWrite) return badRequest("Invalid uris");
		if (method === "POST" && uris.length === 0) return badRequest("No uris provided");
		const ids = uris.map((uri) => /^spotify:track:([A-Za-z0-9]{22})$/.exec(String(uri))?.[1]);
		if (ids.some((trackId) => trackId === undefined || trackId === removedTrackId)) {
			return badRequest("Invalid base62 id");
		}
		const entries = ids.map((trackId) => ({
			is_local: false,
			item: catalogue.find((track) => track.id === trackId) ?? { type: "track", id: trackId },
		}));
		held.set(id, method === "PUT" ? entries : [...(held.get(id) ?? []), ...entries]);
		return Response.json(seed("playlist-snapshot.json"), { status: method === "POST" ? 201 : 200 });
	}

	/** `GET /search` for tracks, from the catalogue by its `isrc:`, `track:` and `artist:` filters. */
	function search(query: URLSearchParams): Response {
		const q = query.get("q") ?? "";
		const limit = Number(query.get("limit") ?? 5);
		if (query.get("type") !== "track") return badRequest("Bad search type field");
		if (q.trim() === "") return badRequest("No search query");
		if (!Number.isInteger(limit) || limit < 1 || limit > searchLimit) {
			return badRequest("Invalid limit");
		}
		// The failure v1's #56 recorded.
		if ((q.match(/"/g) ?? []).length % 2 === 1) return badRequest("Bad search query");
		const { isrc, track, artist } = filtersOf(q);
		const filtered = isrc !== undefined || track !== undefined || artist !== undefined;
		const found = catalogue.filter(
			(candidate) =>
				filtered &&
				(isrc === undefined || candidate.external_ids.isrc?.toLowerCase() === isrc.toLowerCase()) &&
				(track === undefined || holdsWords(candidate.name, track)) &&
				(artist === undefined || candidate.artists.some((a) => holdsWords(a.name, artist))),
		);
		const envelope = seed<{ tracks: Record<string, unknown> }>("search-tracks.json").tracks;
		return Response.json({
			tracks: { ...envelope, limit, total: found.length, items: found.slice(0, limit) },
		});
	}

	async function answer(request: RecordedRequest, base: string, pageSize: number) {
		const { method, path, body } = request;
		if (method === "GET" && path === "/me") return Response.json(me);
		if (method === "GET" && path === "/me/playlists") return page(listed, request, base, pageSize);
		if (method === "POST" && path === "/me/playlists") return create(body);
		if (method === "GET" && path === "/me/tracks") {
			return page(seed<{ items: unknown[] }>("me-tracks.json").items, request, base, pageSize);
		}
		if (method === "GET" && path === "/search") return search(request.query);
		const [, id = "", itemsPath] = /^\/playlists\/([A-Za-z0-9]+)(\/items)?$/.exec(path) ?? [];
		if (id === "") return errorResponse(404);
		if (itemsPath && (method === "POST" || method === "PUT")) return write(method, id, body);
		if (method !== "GET") return errorResponse(404);
		if (id === playlistIds.forbidden) return errorResponse(403);
		if (itemsPath) {
			if (id === playlistIds.missing) return errorResponse(404);
			return page(held.get(id) ?? [], request, base, pageSize);
		}
		const file = details[id];
		return file ? Response.json(await fixture(file)) : errorResponse(404);
	}

	return {
		answer,
		playlist: (id: string) =>
			(held.get(id) ?? []).flatMap((entry) => (entry.item ?? entry.track)?.id ?? []),
		created: () => created.map((playlist) => ({ ...playlist })),
		deletePlaylist(id: string) {
			const at = listed.findIndex((playlist) => playlist.id === id);
			if (at !== -1) listed.splice(at, 1);
		},
	};
}

/**
 * Starts the fake on a free local port. `routes` are tried in order before the recorded API.
 * Lists page `pageSize` at a time.
 */
export function startFakeSpotify(routes: Route[] = [], pageSize = 2): FakeSpotify {
	const requests: RecordedRequest[] = [];
	const { answer, ...live } = library();
	const server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		async fetch(raw) {
			const url = new URL(raw.url);
			const path = url.pathname.replace(/^\/v1/, "");
			const text = await raw.text();
			const request: RecordedRequest = {
				method: raw.method,
				url: `${url.pathname}${url.search}`,
				path,
				query: url.searchParams,
				headers: raw.headers,
				body: text === "" ? undefined : JSON.parse(text),
			};
			requests.push(request);
			for (const route of routes) {
				const response = route(request);
				if (response) return response;
			}
			if (raw.headers.get("Authorization") !== `Bearer ${fakeToken}`) return errorResponse(401);
			return answer(request, `${url.origin}/v1/`, pageSize);
		},
	});
	return {
		apiBase: `${server.url.origin}/v1`,
		requests,
		...live,
		stop: () => server.stop(true),
	};
}

/**
 * Answers `method path` (a path or a pattern) with `response`, leaving every other request alone.
 */
export function on(path: string | RegExp, response: () => Response, method = "GET"): Route {
	return (request) =>
		request.method === method &&
		(typeof path === "string" ? request.path === path : path.test(request.path))
			? response()
			: undefined;
}

/** Answers `path` with `response` the first `times` it is asked, then falls through. */
export function times(
	count: number,
	path: string | RegExp,
	response: () => Response,
	method = "GET",
): Route {
	let left = count;
	const route = on(path, response, method);
	return (request) => {
		if (left <= 0) return undefined;
		const answered = route(request);
		if (answered) left -= 1;
		return answered;
	};
}

/** Spotify's rate-limit answer, asking to wait `seconds`. */
export function rateLimited(seconds: number): Response {
	return Response.json(
		{ error: { status: 429, message: "API rate limit exceeded" } },
		{ status: 429, headers: { "Retry-After": String(seconds) } },
	);
}

/** A URL nothing listens on: the fake, started and stopped. */
export async function unreachableApiBase(): Promise<string> {
	const fake = startFakeSpotify();
	await fake.stop();
	return fake.apiBase;
}

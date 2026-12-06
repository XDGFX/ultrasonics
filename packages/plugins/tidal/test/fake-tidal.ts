// An in-process Tidal API that answers from `fixtures/` in the JSON:API shapes of Tidal's OpenAPI
// document (`info.version` 2026.12.04.1), pages by cursor and records every request it receives.
// Code, so it lives outside `test/fixtures`, where the type-check would not see it.
import { join } from "node:path";

const fixtures = join(import.meta.dir, "fixtures");

/** The access token the fake accepts; any other is refused with a `401`. */
export const fakeToken = "tidal-fake-access-token-c0ffee";

/** The country `GET /users/me` reports. */
export const fakeCountry = "AU";

/** Playlist ids the fixtures hold. Tidal's ids are opaque; these happen to be UUIDs. */
export const playlistIds = {
	focus: "6a2f3c1e-0b1d-4c55-9a43-6f1d2e3c4b5a",
	roadTrip: "7b3a4d2f-1c2e-4d66-8b54-7a2e3f4d5c6b",
	gym: "9d5c6f4b-3e4a-4f88-8d76-9c4a5b6f7e8d",
	sharedMix: "8c4b5e3a-2d3f-4e77-9c65-8b3f4a5e6d7c",
	someoneElses: "0e6d7a5c-4f5b-4a99-9e87-0d5b6c7a8f9e",
	/** Answers `403`, as a private playlist of someone else's does. */
	forbidden: "f0f0f0f0-0000-4000-8000-000000000403",
	/** Answers `404`, as a deleted playlist does. */
	missing: "f0f0f0f0-0000-4000-8000-000000000404",
} as const;

/** The playlists `filter[owners.id]=me` lists, in order. */
const owned = [playlistIds.focus, playlistIds.roadTrip, playlistIds.gym];
/** The playlists `filter[collaborators.id]=me` lists, in order: Road Trip is in both. */
const collaborative = [playlistIds.roadTrip, playlistIds.sharedMix];

/** The most ISRCs one lookup may carry, as the document says; more answers `400`. */
export const isrcsPerRequest = 20;

/**
 * How `GET /tracks?filter[isrc]` answers. The document lists it for client credentials or an
 * internal scope only, so a user token may be accepted, or refused in any of these ways.
 */
export type IsrcLookupAnswer = "accepted" | "refused-403" | "refused-404" | "empty-200";

export interface RecordedRequest {
	method: string;
	/** The path and query string, exactly as received. */
	url: string;
	path: string;
	query: URLSearchParams;
	headers: Headers;
}

/** Answers one request, or `undefined` to fall through to the fixtures. */
export type Route = (request: RecordedRequest) => Response | undefined;

export interface FakeTidalOptions {
	routes?: Route[];
	/** Items per page; Tidal's own is about 20, and can't be chosen by the client. */
	pageSize?: number;
	/** `meta` puts the cursor in `links.meta.nextCursor` as well; `next-only` only in `links.next`. */
	cursors?: "meta" | "next-only";
	isrcLookup?: IsrcLookupAnswer;
}

export interface FakeTidal {
	/** The API base, as `createTidalPlugin({ apiBase })` takes it. */
	apiBase: string;
	requests: RecordedRequest[];
	stop(): Promise<void>;
}

interface Resource {
	id: string;
	type: string;
	attributes: Record<string, unknown>;
	relationships?: Record<string, { data: { id: string; type: string }[] }>;
}

interface Identifier {
	id: string;
	type: string;
	meta: Record<string, string>;
}

const load = <T>(name: string): Promise<T> => Bun.file(join(fixtures, name)).json();

const [user, artists, albums, tracks, videos, playlists, playlistItems, favourites] =
	await Promise.all([
		load<unknown>("user-me.json"),
		load<Resource[]>("artists.json"),
		load<Resource[]>("albums.json"),
		load<Resource[]>("tracks.json"),
		load<Resource[]>("videos.json"),
		load<Resource[]>("playlists.json"),
		load<Record<string, Identifier[]>>("playlist-items.json"),
		load<Identifier[]>("user-collection-tracks.json"),
	]);

const byId = (resources: Resource[]) => new Map(resources.map((r) => [`${r.type}:${r.id}`, r]));
const resources = byId([...artists, ...albums, ...tracks, ...videos, ...playlists]);
const find = (type: string, id: string) => resources.get(`${type}:${id}`);

/** A JSON:API errors document, as the document's `Default4xxResponseBody`s are. */
export function errorResponse(status: number, code: string, detail: string): Response {
	return Response.json(
		{ errors: [{ id: crypto.randomUUID(), status: String(status), code, detail }] },
		{ status, headers: { "Content-Type": "application/vnd.api+json" } },
	);
}

const document = (body: unknown) =>
	Response.json(body, { headers: { "Content-Type": "application/vnd.api+json" } });

/** The resources an included track names in `relationship`, when the include asks for them. */
function related(track: Resource, relationship: string): Resource[] {
	return (track.relationships?.[relationship]?.data ?? []).flatMap((ref) => {
		const resource = find(ref.type, ref.id);
		return resource ? [resource] : [];
	});
}

/** `included` for `items`, a page of identifiers, following the request's `include` paths. */
function includedFor(items: { id: string; type: string }[], include: string[]): Resource[] {
	const included = new Map<string, Resource>();
	const add = (resource: Resource) => included.set(`${resource.type}:${resource.id}`, resource);
	const wants = (path: string) => include.includes(path);
	for (const item of items) {
		const resource = find(item.type, item.id);
		if (!resource) continue;
		add(resource);
		if (resource.type !== "tracks") continue;
		for (const relationship of ["artists", "albums"]) {
			if (wants(`items.tracks:${relationship}`) || wants(`items.${relationship}`)) {
				for (const other of related(resource, relationship)) add(other);
			}
		}
	}
	return [...included.values()];
}

export function startFakeTidal(options: FakeTidalOptions = {}): FakeTidal {
	const { routes = [], pageSize = 20, cursors = "meta", isrcLookup = "accepted" } = options;
	const requests: RecordedRequest[] = [];

	/** One page of `all`, by an opaque cursor that is the offset, base64url-encoded. */
	function page<T>(all: T[], request: RecordedRequest) {
		const cursor = request.query.get("page[cursor]");
		const offset = cursor === null ? 0 : Number(Buffer.from(cursor, "base64url").toString());
		const items = all.slice(offset, offset + pageSize);
		const self = `${request.path}?${request.query}`;
		const links: Record<string, unknown> = { self };
		if (offset + pageSize < all.length) {
			const nextCursor = Buffer.from(String(offset + pageSize)).toString("base64url");
			const next = new URLSearchParams(request.query);
			next.set("page[cursor]", nextCursor);
			links.next = `${request.path}?${next}`;
			if (cursors === "meta") links.meta = { nextCursor };
		}
		return { items, links };
	}

	const includeOf = (request: RecordedRequest) =>
		(request.query.get("include") ?? "").split(",").filter((path) => path !== "");

	function answer(request: RecordedRequest): Response | Promise<Response> {
		const { path, query } = request;
		if (path === "/users/me") return document(user);

		if (path === "/playlists") {
			const owner = query.get("filter[owners.id]");
			const collaborator = query.get("filter[collaborators.id]");
			const ids = owner === "me" ? owned : collaborator === "me" ? collaborative : undefined;
			if (!ids) return errorResponse(400, "INVALID_REQUEST", "A filter is required");
			const { items, links } = page(ids, request);
			return document({ data: items.map((id) => find("playlists", id)), links });
		}

		const playlist = /^\/playlists\/([^/]+)(\/relationships\/items)?$/.exec(path);
		if (playlist) {
			const id = decodeURIComponent(playlist[1] ?? "");
			if (id === playlistIds.forbidden) {
				return errorResponse(403, "UNAUTHORIZED", "Access forbidden");
			}
			const resource = find("playlists", id);
			if (!resource) return errorResponse(404, "NOT_FOUND", "Resource not found");
			if (!playlist[2]) return document({ data: resource, links: { self: path } });
			const { items, links } = page(playlistItems[id] ?? [], request);
			return document({ data: items, links, included: includedFor(items, includeOf(request)) });
		}

		if (path === "/userCollectionTracks/me/relationships/items") {
			const sort = query.get("sort") ?? "-addedAt";
			const direction = sort === "-addedAt" ? -1 : sort === "addedAt" ? 1 : 0;
			if (direction === 0) return errorResponse(400, "INVALID_REQUEST", "Unsupported sort");
			const sorted = favourites.toSorted(
				(a, b) => direction * (a.meta.addedAt ?? "").localeCompare(b.meta.addedAt ?? ""),
			);
			const { items, links } = page(sorted, request);
			return document({ data: items, links, included: includedFor(items, includeOf(request)) });
		}

		if (path === "/tracks" && query.has("filter[isrc]")) {
			const isrcs = (query.get("filter[isrc]") ?? "").split(",");
			if (isrcs.length > isrcsPerRequest) {
				return errorResponse(400, "INVALID_REQUEST", "Too many ISRCs");
			}
			if (isrcLookup === "refused-403") {
				return errorResponse(403, "UNAUTHORIZED", "Access forbidden");
			}
			if (isrcLookup === "refused-404") return errorResponse(404, "NOT_FOUND", "Not found");
			const found =
				isrcLookup === "empty-200"
					? []
					: isrcs.flatMap((isrc) => {
							const track = tracks.find((t) => t.attributes.isrc === isrc);
							return track ? [track] : [];
						});
			const include = includeOf(request);
			const included = new Map<string, Resource>();
			for (const track of found) {
				for (const relationship of ["artists", "albums"]) {
					if (!include.includes(relationship)) continue;
					for (const other of related(track, relationship)) {
						included.set(`${other.type}:${other.id}`, other);
					}
				}
			}
			return document({
				data: found,
				links: { self: `${path}?${query}` },
				included: [...included.values()],
			});
		}

		return errorResponse(404, "NOT_FOUND", "Resource not found");
	}

	const server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		async fetch(raw) {
			const url = new URL(raw.url);
			const request: RecordedRequest = {
				method: raw.method,
				url: `${url.pathname}${url.search}`,
				path: url.pathname.replace(/^\/v2/, ""),
				query: url.searchParams,
				headers: raw.headers,
			};
			requests.push(request);
			for (const route of routes) {
				const routed = route(request);
				if (routed) return routed;
			}
			if (raw.headers.get("Authorization") !== `Bearer ${fakeToken}`) {
				return errorResponse(401, "UNAUTHORIZED", "Invalid or expired token");
			}
			return answer(request);
		},
	});

	return {
		apiBase: `${server.url.origin}/v2`,
		requests,
		stop: () => server.stop(true),
	};
}

/** Answers `path` with `response`, before the fixtures. */
export function on(path: string | RegExp, response: () => Response, method = "GET"): Route {
	return (request) =>
		request.method === method &&
		(typeof path === "string" ? request.path === path : path.test(request.path))
			? response()
			: undefined;
}

/** Answers `path` with `response` the first `count` times it is asked, then falls through. */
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

/** A `429`, with `Retry-After` in seconds when given. */
export function rateLimited(seconds?: number): Response {
	const response = errorResponse(429, "TOO_MANY_REQUESTS", "Rate limit exceeded");
	if (seconds !== undefined) response.headers.set("Retry-After", String(seconds));
	return response;
}

/** A URL nothing listens on: the fake, started and stopped. */
export async function unreachableApiBase(): Promise<string> {
	const fake = startFakeTidal();
	await fake.stop();
	return fake.apiBase;
}

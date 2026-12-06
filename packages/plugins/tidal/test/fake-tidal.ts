// An in-process Tidal API that answers from `fixtures/` in the JSON:API shapes of Tidal's OpenAPI
// document (`info.version` 2026.12.04.1), pages by cursor, searches the fixtures' tracks by their
// words, takes the playlist writes on a copy of the fixtures and records every request it receives.
// Code, so it lives outside `test/fixtures`, where the type-check would not see it.
import { join } from "node:path";
import { normaliseIsrc } from "@ultrasonics/plugin-sdk";
import { z } from "zod";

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

/** The playlists `filter[owners.id]=me` lists, in order; a created one joins the end. */
const owned = [playlistIds.focus, playlistIds.roadTrip, playlistIds.gym];
/** The playlists `filter[collaborators.id]=me` lists, in order: Road Trip is in both. */
const collaborative = [playlistIds.roadTrip, playlistIds.sharedMix];

/** The most ISRCs one lookup may carry, as the document says; more answers `400`. */
export const isrcsPerRequest = 20;

/** The most items one add or remove may carry, as the document says; more answers `400`. */
export const itemsPerWrite = 50;

/** The longest `filter[query]` a search takes, as the document says; longer answers `400`. */
export const searchQueryLength = 256;

/**
 * The words of a search query or of a track's title, version and artists. Search matches a track
 * when every word of the query is one of the track's. Like a naive index, it splits on whitespace
 * and ASCII punctuation but the apostrophe, so `“`, `”` and `’` stay part of their word: `let’s`
 * finds nothing indexed as `let's`.
 */
function searchWords(text: string): string[] {
	return text
		.toLowerCase()
		.split(/[\s!-&(-/:-@[-`{-~]+/)
		.filter((word) => word !== "");
}

/** A track Tidal no longer offers: an add reports it in `meta.skipped` as `NOT_FOUND`. */
export const unavailableTrackId = "3999";

/** An item of a playlist, as the fake holds it. */
export interface PlaylistItem {
	id: string;
	type: string;
	itemId: string;
}

/** A playlist `POST /playlists` made, with the attributes it was sent. */
export interface CreatedPlaylist {
	id: string;
	name: string;
	description?: string;
	accessType?: string;
}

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
	/** A write's JSON body, parsed. */
	body?: unknown;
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
	/** What a playlist holds now, in order; `undefined` for one the fake doesn't know. */
	items(playlistId: string): PlaylistItem[] | undefined;
	/** The playlists created, in order. */
	created(): CreatedPlaylist[];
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

// The write payloads, as the document's `Playlists…Operation_Payload` schemas describe them.
const CreateAttributes = z.strictObject({
	name: z.string().min(1).max(250),
	description: z.string().max(500).optional(),
	accessType: z.enum(["PUBLIC", "UNLISTED"]).optional(),
});
const CreateBody = z.object({
	data: z.object({ type: z.literal("playlists"), attributes: CreateAttributes }),
});
const ItemType = z.enum(["tracks", "videos"]);
const AddBody = z.object({
	data: z
		.array(z.object({ id: z.string().min(1), type: ItemType }))
		.min(1)
		.max(itemsPerWrite),
	meta: z.object({ onDuplicates: z.enum(["ADD", "FAIL", "SKIP"]).optional() }).optional(),
});
const RemoveBody = z.object({
	data: z
		.array(
			z.object({
				id: z.string().min(1),
				type: ItemType,
				meta: z.object({ itemId: z.string().min(1).max(36) }),
			}),
		)
		.min(1)
		.max(itemsPerWrite),
});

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

	// What writes change, copied so that each fake starts from the fixtures.
	const ownedNow: string[] = [...owned];
	const collaborators: string[] = [...collaborative];
	const holding = new Map(Object.entries(playlistItems).map(([id, list]) => [id, [...list]]));
	const createdPlaylists = new Map<string, Resource>();
	const createRequests: CreatedPlaylist[] = [];
	let itemsAdded = 0;
	const playlistOf = (id: string) => createdPlaylists.get(id) ?? find("playlists", id);
	const writable = (id: string) => ownedNow.includes(id) || collaborators.includes(id);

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

	/** `POST /playlists`, as `PlaylistsCreateOperation_Payload` describes its body. */
	function create(body: unknown): Response {
		const attributes = CreateBody.safeParse(body).data?.data.attributes;
		if (!attributes) return errorResponse(400, "INVALID_REQUEST", "Invalid playlist");
		const id = crypto.randomUUID();
		const resource: Resource = {
			id,
			type: "playlists",
			attributes: { ...attributes, numberOfItems: 0, playlistType: "USER" },
		};
		createdPlaylists.set(id, resource);
		createRequests.push({ id, ...attributes });
		ownedNow.push(id);
		holding.set(id, []);
		return Response.json(
			{ data: resource, links: { self: `/playlists/${id}` } },
			{ status: 201, headers: { "Content-Type": "application/vnd.api+json" } },
		);
	}

	/**
	 * `POST /playlists/{id}/relationships/items`: adds at the end, honouring `meta.onDuplicates`
	 * against what the playlist held before the request, and reports what it left out in
	 * `meta.skipped`.
	 */
	function add(id: string, body: unknown): Response {
		const parsed = AddBody.safeParse(body);
		if (!parsed.success) return errorResponse(400, "INVALID_REQUEST", "Invalid items");
		const items = holding.get(id) ?? [];
		const present = new Set(items.map((item) => `${item.type}:${item.id}`));
		const onDuplicates = parsed.data.meta?.onDuplicates ?? "ADD";
		const requested = parsed.data.data;
		if (onDuplicates === "FAIL" && requested.some((r) => present.has(`${r.type}:${r.id}`))) {
			return errorResponse(409, "CONFLICT", "Already present");
		}
		const added: Identifier[] = [];
		const skipped: { id: string; type: string; reason: string }[] = [];
		for (const { id: itemId, type } of requested) {
			if (itemId === unavailableTrackId) {
				skipped.push({ id: itemId, type, reason: "NOT_FOUND" });
			} else if (onDuplicates === "SKIP" && present.has(`${type}:${itemId}`)) {
				skipped.push({ id: itemId, type, reason: "ALREADY_PRESENT" });
			} else {
				itemsAdded += 1;
				added.push({ id: itemId, type, meta: { itemId: `added-${itemsAdded}` } });
			}
		}
		holding.set(id, [...items, ...added]);
		return document({
			data: added,
			links: { self: `/playlists/${id}/relationships/items` },
			meta: { skipped },
		});
	}

	/** `DELETE /playlists/{id}/relationships/items`: removes each occurrence named by `itemId`. */
	function remove(id: string, body: unknown): Response {
		const parsed = RemoveBody.safeParse(body);
		if (!parsed.success) return errorResponse(400, "INVALID_REQUEST", "Invalid items");
		const items = holding.get(id) ?? [];
		const byItemId = new Map(items.map((item) => [item.meta.itemId, item]));
		for (const entry of parsed.data.data) {
			const item = byItemId.get(entry.meta.itemId);
			if (!item || item.id !== entry.id || item.type !== entry.type) {
				return errorResponse(400, "INVALID_REQUEST", "No such item");
			}
		}
		const removed = new Set(parsed.data.data.map((entry) => entry.meta.itemId));
		holding.set(
			id,
			items.filter((item) => !removed.has(item.meta.itemId ?? "")),
		);
		return document({ links: { self: `/playlists/${id}/relationships/items` } });
	}

	function write(request: RecordedRequest): Response | undefined {
		const { method, path, headers, body } = request;
		if (method === "GET") return undefined;
		if (headers.get("Content-Type") !== "application/vnd.api+json") {
			return errorResponse(415, "UNSUPPORTED_MEDIA_TYPE", "Unsupported media type");
		}
		if (method === "POST" && path === "/playlists") return create(body);
		const items = /^\/playlists\/([^/]+)\/relationships\/items$/.exec(path);
		const id = decodeURIComponent(items?.[1] ?? "");
		if (!items || !playlistOf(id)) return errorResponse(404, "NOT_FOUND", "Resource not found");
		if (!writable(id)) return errorResponse(403, "UNAUTHORIZED", "Access forbidden");
		if (method === "POST") return add(id, body);
		if (method === "DELETE") return remove(id, body);
		return errorResponse(405, "METHOD_NOT_ALLOWED", "Method not allowed");
	}

	function answer(request: RecordedRequest): Response | Promise<Response> {
		const { path, query } = request;
		const written = write(request);
		if (written) return written;
		if (path === "/users/me") return document(user);

		if (path === "/playlists") {
			const owner = query.get("filter[owners.id]");
			const collaborator = query.get("filter[collaborators.id]");
			const ids = owner === "me" ? ownedNow : collaborator === "me" ? collaborative : undefined;
			if (!ids) return errorResponse(400, "INVALID_REQUEST", "A filter is required");
			const { items, links } = page(ids, request);
			return document({ data: items.map(playlistOf), links });
		}

		const playlist = /^\/playlists\/([^/]+)(\/relationships\/items)?$/.exec(path);
		if (playlist) {
			const id = decodeURIComponent(playlist[1] ?? "");
			if (id === playlistIds.forbidden) {
				return errorResponse(403, "UNAUTHORIZED", "Access forbidden");
			}
			const resource = playlistOf(id);
			if (!resource) return errorResponse(404, "NOT_FOUND", "Resource not found");
			if (!playlist[2]) return document({ data: resource, links: { self: path } });
			const { items, links } = page(holding.get(id) ?? [], request);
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
							const track = tracks.find(
								(t) => normaliseIsrc(String(t.attributes.isrc ?? "")) === normaliseIsrc(isrc),
							);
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

		if (path === "/searchResults") return search(request);

		return errorResponse(404, "NOT_FOUND", "Resource not found");
	}

	/**
	 * `GET /searchResults`, as `SearchResults_Multi_Resource_Data_Document`: one `searchResults`
	 * resource whose `tracks` relationship holds the first page of matching tracks, and the tracks,
	 * artists and albums the `include` paths ask for.
	 */
	function search(request: RecordedRequest): Response {
		const query = request.query.get("filter[query]") ?? "";
		const length = [...query].length;
		if (length < 1 || length > searchQueryLength) {
			return errorResponse(400, "INVALID_REQUEST", "filter[query] is out of bounds");
		}
		const words = searchWords(query);
		const found = tracks.filter((track) => {
			const indexed = new Set(
				searchWords(
					[
						track.attributes.title,
						track.attributes.version,
						...related(track, "artists").map((artist) => artist.attributes.name),
					].join(" "),
				),
			);
			return words.length > 0 && words.every((word) => indexed.has(word));
		});
		const ranked = found.toSorted(
			(a, b) => Number(b.attributes.popularity ?? 0) - Number(a.attributes.popularity ?? 0),
		);
		const { items, links: tracksLinks } = page(
			ranked.map((track) => ({ id: track.id, type: track.type })),
			{ ...request, path: `/searchResults/${encodeURIComponent(query)}/relationships/tracks` },
		);
		const include = includeOf(request);
		const included = new Map<string, Resource>();
		const add = (resource: Resource) => included.set(`${resource.type}:${resource.id}`, resource);
		for (const item of items) {
			const track = find(item.type, item.id);
			if (!track || !include.some((path) => path.split(".")[0] === "tracks")) continue;
			add(track);
			for (const relationship of ["artists", "albums"]) {
				if (!include.includes(`tracks.${relationship}`)) continue;
				for (const other of related(track, relationship)) add(other);
			}
		}
		return document({
			data: [
				{
					id: query,
					type: "searchResults",
					attributes: { query, trackingId: crypto.randomUUID() },
					relationships: { tracks: { data: items, links: tracksLinks } },
				},
			],
			included: [...included.values()],
			links: { self: `${request.path}?${request.query}` },
		});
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
			if (raw.method !== "GET") request.body = await raw.json().catch(() => undefined);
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
		items: (id) =>
			holding
				.get(id)
				?.map((item) => ({ id: item.id, type: item.type, itemId: item.meta.itemId ?? "" })),
		created: () => [...createRequests],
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

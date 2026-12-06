// An in-process Subsonic server on `Bun.serve`: a small library and its playlists, kept in memory
// and seeded from `fixtures/`. It checks every sign-in and records every request it receives.
// Code, so it lives outside `test/fixtures`, where the type-check would not see it.
import { createHash } from "node:crypto";
import { join } from "node:path";

const fixtures = join(import.meta.dir, "fixtures");

/**
 * Which server the fake behaves as, where the research found they differ
 * (`docs/research/subsonic-api.md`). `legacy` is a server without OpenSubsonic.
 */
export type Flavour = "navidrome" | "gonic" | "legacy";

/** The user the fake signs in, who owns most of `getPlaylists.json`. */
export const fakeUsername = "ultra";
export const fakePassword = "fake-subsonic-password-c0ffee";
/** The same user's API key, which only the `navidrome` flavour takes. */
export const fakeApiKey = "nds_fakeSubsonicKeyC0ffee01";
/** The owner of the public playlist in `getPlaylists.json` that isn't the fake user's. */
export const otherUsername = "someone-else";

/** The playlist in `getPlaylists.json` whose songs `getPlaylist.json` holds. */
export const morningPlaylistId = "800000001";

export interface RecordedRequest {
	method: string;
	/** The endpoint the path names, without `.view`: empty for a path outside `rest/`. */
	endpoint: string;
	/** The path and query string, exactly as received. */
	url: string;
	path: string;
	/** The parameters that travelled in the URL. */
	query: URLSearchParams;
	/** The parameters that travelled in a form body. */
	form: URLSearchParams;
	headers: Headers;
}

/** Answers one request, or `undefined` to fall through to the fake's own answer. */
export type Route = (
	request: RecordedRequest,
) => Response | undefined | Promise<Response | undefined>;

/** A song as the server holds it: raw, so a test can add one the API's schema wouldn't allow. */
type Child = Record<string, unknown> & { id: string };

export interface NewPlaylist {
	name: string;
	songIds?: string[];
	comment?: string;
	/** Defaults to the fake user. */
	owner?: string;
	public?: boolean;
	/** A smart playlist: one the server fills itself and won't let anyone write. */
	smart?: boolean;
}

interface StoredPlaylist extends Required<Omit<NewPlaylist, "comment">> {
	id: string;
	comment?: string;
	/** Fields of the listing the fake doesn't model, carried as recorded. */
	rest: Record<string, unknown>;
}

export interface FakeSubsonic {
	/** The server's base URL, with any base path and a trailing slash. */
	url: string;
	requests: RecordedRequest[];
	/** Adds a song to the library, exactly as given. */
	addSong(child: Child): void;
	/** Adds a playlist after those already held, and answers its id. */
	addPlaylist(playlist: NewPlaylist): string;
	stop(): Promise<void>;
}

interface Fixture {
	endpoint: string;
	source: "documented" | "recorded";
	response: { "subsonic-response": Record<string, unknown> };
}

// `require` keeps the fake's start synchronous.
function fixture(name: string): Fixture {
	return require(join(fixtures, name)) as Fixture;
}

/** A fixture's payload, less the fields every response carries. */
function payloadOf(name: string): Record<string, unknown> {
	const { status, version, type, serverVersion, openSubsonic, ...payload } =
		fixture(name).response["subsonic-response"];
	return payload;
}

/** The fields every response of a flavour carries. `navidrome`'s are `ping.json`'s. */
const envelopes: Record<Flavour, Record<string, unknown>> = {
	navidrome: fixture("ping.json").response["subsonic-response"],
	gonic: {
		status: "ok",
		version: "1.16.1",
		type: "gonic",
		serverVersion: "v0.23.0",
		openSubsonic: true,
	},
	legacy: { status: "ok", version: "1.16.1" },
};

/** What `getOpenSubsonicExtensions` lists. `legacy` has no such endpoint. */
const extensions: Record<Flavour, unknown[] | undefined> = {
	navidrome: payloadOf("getOpenSubsonicExtensions.json").openSubsonicExtensions as unknown[],
	gonic: ["transcodeOffset", "formPost", "songLyrics", "topSongsByArtistId", "transcoding"].map(
		(name) => ({ name, versions: [1] }),
	),
	legacy: undefined,
};

/** The API's documented messages for the errors the fake answers itself. */
const errorMessages: Record<number, string> = {
	10: "Required parameter is missing.",
	40: "Wrong username or password.",
	41: "Token authentication not supported for LDAP users.",
	42: "Provided authentication mechanism not supported.",
	43: "Multiple conflicting authentication mechanisms provided.",
	44: "Invalid API key.",
	50: "User is not authorized for the given operation.",
	70: "The requested data was not found.",
};

/** A successful answer of `flavour`, carrying `payload`. */
export function ok(payload: Record<string, unknown> = {}, flavour: Flavour = "navidrome") {
	return Response.json({ "subsonic-response": { ...envelopes[flavour], ...payload } });
}

/** A Subsonic error in `error-70.json`'s shape: HTTP 200, with `status: "failed"`. */
export function failed(code: number, message = errorMessages[code] ?? "Something went wrong.") {
	const body = fixture("error-70.json").response["subsonic-response"];
	return Response.json({ "subsonic-response": { ...body, error: { code, message } } });
}

/** The token the API asks for: the lower-case hex MD5 of the password followed by the salt. */
export function expectedToken(password: string, salt: string): string {
	return createHash("md5").update(`${password}${salt}`).digest("hex");
}

/** The parameters of a request wherever they travelled, a form body's over the URL's. */
export function parametersOf(request: RecordedRequest): URLSearchParams {
	return new URLSearchParams([...request.query, ...request.form]);
}

/** The requests that carried a sign-in: every one but the extensions probe. */
export function signedIn(requests: RecordedRequest[]): RecordedRequest[] {
	return requests.filter((request) => request.endpoint !== "getOpenSubsonicExtensions");
}

/** Answers `endpoint` with `response`, leaving every other request alone. */
export function on(endpoint: string, response: () => Response | Promise<Response>): Route {
	return (request) => (request.endpoint === endpoint ? response() : undefined);
}

function notFound(): Response {
	return new Response("<html><body>404 page not found</body></html>", {
		status: 404,
		headers: { "Content-Type": "text/html" },
	});
}

/** What a server answers without `f=json`: XML, the API's default. */
function xml(): Response {
	return new Response(
		'<?xml version="1.0" encoding="UTF-8"?>\n<subsonic-response xmlns="http://subsonic.org/restapi" status="ok" version="1.16.1"/>',
		{ headers: { "Content-Type": "application/xml" } },
	);
}

export interface FakeOptions {
	flavour?: Flavour;
	/** A path the server is served under, as behind a reverse proxy: `/music`. */
	basePath?: string;
	/** Tried in order before the fake's own answer. */
	routes?: Route[];
}

/** Starts the fake on a free local port, as `navidrome` unless told otherwise. */
export function startFakeSubsonic(options: FakeOptions = {}): FakeSubsonic {
	const { flavour = "navidrome", basePath = "", routes = [] } = options;
	const takesFormPost =
		extensions[flavour]?.some((extension) => {
			return (extension as { name: string }).name === "formPost";
		}) ?? false;

	const library = new Map<string, Child>();
	for (const song of (payloadOf("search3.json").searchResult3 as { song: Child[] }).song) {
		library.set(song.id, song);
	}
	// Only `getPlaylist.json`'s songs were written down, so every other seeded playlist is empty.
	const morning = payloadOf("getPlaylist.json").playlist as { id: string; entry: Child[] };
	const playlists = new Map<string, StoredPlaylist>();
	const listed = payloadOf("getPlaylists.json").playlists as {
		playlist: (Record<string, unknown> & { id: string; name: string; owner: string })[];
	};
	for (const { id, name, comment, owner, public: isPublic, readonly, ...rest } of listed.playlist) {
		playlists.set(id, {
			id,
			name,
			...(typeof comment === "string" ? { comment } : {}),
			owner,
			public: isPublic === true,
			smart: readonly === true && owner === fakeUsername,
			songIds: id === morning.id ? morning.entry.map((entry) => entry.id) : [],
			rest,
		});
	}
	let nextPlaylistId = 800001000;

	/** `undefined` when the sign-in is good, else the refusal a server would send. */
	function refusal(parameters: URLSearchParams): Response | undefined {
		if (!parameters.has("v") || !parameters.has("c")) return failed(10);
		const apiKey = parameters.get("apiKey");
		if (flavour === "navidrome" && apiKey !== null) {
			if (["u", "p", "t", "s"].some((name) => parameters.has(name))) return failed(43);
			return apiKey === fakeApiKey ? undefined : failed(44);
		}
		const [username, token, salt] = ["u", "t", "s"].map((name) => parameters.get(name));
		// `p` is not taken: the plugin must never send it.
		if (username == null || token == null || salt == null) return failed(10);
		const good = username === fakeUsername && token === expectedToken(fakePassword, salt);
		return good ? undefined : failed(40);
	}

	/** One playlist as `getPlaylists` lists it. Navidrome alone says which are read-only. */
	function listing(playlist: StoredPlaylist): Record<string, unknown> {
		const songs = playlist.songIds.flatMap((id) => library.get(id) ?? []);
		return {
			id: playlist.id,
			name: playlist.name,
			...(playlist.comment === undefined ? {} : { comment: playlist.comment }),
			owner: playlist.owner,
			public: playlist.public,
			...playlist.rest,
			songCount: songs.length,
			duration: songs.reduce((total, song) => total + (Number(song.duration) || 0), 0),
			...(flavour === "navidrome"
				? { readonly: playlist.smart || playlist.owner !== fakeUsername }
				: {}),
		};
	}

	function answer(request: RecordedRequest): Response {
		// A server without the extension reads nothing from a form body.
		const parameters = takesFormPost ? parametersOf(request) : request.query;
		if (request.endpoint === "") return notFound();
		if (parameters.get("f") !== "json") return xml();
		if (request.endpoint === "getOpenSubsonicExtensions") {
			const offered = extensions[flavour];
			return offered === undefined ? notFound() : ok({ openSubsonicExtensions: offered }, flavour);
		}
		const refused = refusal(parameters);
		if (refused) return refused;
		switch (request.endpoint) {
			case "ping":
				return ok({}, flavour);
			case "getPlaylists": {
				// The user's own playlists and other users' public ones.
				const visible = [...playlists.values()].filter(
					(playlist) => playlist.owner === fakeUsername || playlist.public,
				);
				// Navidrome leaves an empty list out of its JSON.
				return ok(
					{ playlists: visible.length > 0 ? { playlist: visible.map(listing) } : {} },
					flavour,
				);
			}
			case "getPlaylist": {
				const id = parameters.get("id");
				if (id === null) return failed(10);
				const playlist = playlists.get(id);
				if (playlist === undefined) return failed(70);
				const entry = playlist.songIds.flatMap((songId) => library.get(songId) ?? []);
				return ok(
					{ playlist: { ...listing(playlist), ...(entry.length > 0 ? { entry } : {}) } },
					flavour,
				);
			}
			default:
				return notFound();
		}
	}

	const requests: RecordedRequest[] = [];
	const server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		async fetch(raw) {
			const url = new URL(raw.url);
			const isForm = raw.headers
				.get("Content-Type")
				?.startsWith("application/x-www-form-urlencoded");
			const endpoint = url.pathname.startsWith(`${basePath}/rest/`)
				? url.pathname.slice(`${basePath}/rest/`.length).replace(/\.view$/, "")
				: "";
			const request: RecordedRequest = {
				method: raw.method,
				endpoint,
				url: `${url.pathname}${url.search}`,
				path: url.pathname,
				query: url.searchParams,
				form: new URLSearchParams(raw.method === "POST" && isForm ? await raw.text() : ""),
				headers: raw.headers,
			};
			requests.push(request);
			for (const route of routes) {
				const response = await route(request);
				if (response) return response;
			}
			return answer(request);
		},
	});

	return {
		url: `${server.url.origin}${basePath}/`,
		requests,
		addSong: (child) => void library.set(child.id, child),
		addPlaylist(playlist) {
			const id = String(nextPlaylistId++);
			playlists.set(id, {
				id,
				name: playlist.name,
				...(playlist.comment === undefined ? {} : { comment: playlist.comment }),
				owner: playlist.owner ?? fakeUsername,
				public: playlist.public ?? false,
				smart: playlist.smart ?? false,
				songIds: playlist.songIds ?? [],
				rest: {},
			});
			return id;
		},
		stop: () => server.stop(true),
	};
}

/** A URL nothing listens on: the fake, started and stopped. */
export async function unreachableUrl(): Promise<string> {
	const fake = startFakeSubsonic();
	await fake.stop();
	return fake.url;
}

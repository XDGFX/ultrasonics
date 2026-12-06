// An in-process music.apple.com that replays `fixtures/` and records every request it receives.
// Code, so it lives outside `test/fixtures`, where the type-check would not see it.
//
// The fixtures are pages saved on 6 December 2026 from the `au` storefront, with the plugin's own
// headers, and trimmed by the rule of spec #269: the HTML outside the `serialized-server-data`
// element is cut to a minimal document; inside its JSON, every section but the header, the track
// list and the footer is dropped, and so are the keys `artwork`, `tallArtwork`, `videoArtwork`,
// `tallVideoArtwork`, `containerArtwork`, `playAction`, `pauseAction`, `resumeAction`,
// `playButton`, `shuffleButton`, `impressionMetrics`, `actionMetrics`, `pageMetrics`,
// `invalidationRules` and `siriBannerConfiguration` at any depth. `not-found.html` is whole.
//
// `playlist-shared.html` is a person's shared playlist, so its owner's name, profile id and
// profile handle, and the playlist's name, slug and id, are invented ones everywhere they occur.
// Its track list is cut to five songs, and its header count and footer text say five to match.
import { join } from "node:path";

const fixtures = join(import.meta.dir, "fixtures");

export interface FakePlaylist {
	id: string;
	/** The slug of the canonical address; any other is redirected to it. */
	slug: string;
	fixture: string;
}

/** The playlists the fake has a page for. */
export const playlists = {
	/** "Today's Hits", editorial: 100 songs, and a description with markup. */
	hits: {
		id: "pl.f4d106fed2bd41149aaacabb233eb5eb",
		slug: "todays-hits",
		fixture: "playlist-todays-hits.html",
	},
	/** "10 Years of Apple Music: Top Songs": cut off at 300 songs, with `nextIntent` set. */
	topSongs: {
		id: "pl.c125e4b2998a4015abbe6b9ae90d5479",
		slug: "10-years-of-apple-music-top-songs",
		fixture: "playlist-top-songs.html",
	},
	/** A playlist a person shared: five songs, no description, a title with a trailing space. */
	shared: {
		id: "pl.u-Zx8dQvLmRt3KpW",
		slug: "kitchen-radio",
		fixture: "playlist-shared.html",
	},
} as const satisfies Record<string, FakePlaylist>;

/** An id no page exists for, which answers 404 as a removed playlist did live. */
export const missingId = "pl.u-zzzzNotARealOne00";

export interface RecordedRequest {
	method: string;
	path: string;
	/** The query string with its `?`, or `""`. */
	search: string;
	headers: Headers;
}

/** Answers one request, or `undefined` to fall through to the saved pages. */
export type Route = (
	request: RecordedRequest,
) => Promise<Response | undefined> | Response | undefined;

export interface FakeAppleMusic {
	/** The site's origin, as `createAppleMusicPlugin({ siteBase })` takes it. */
	siteBase: string;
	requests: RecordedRequest[];
	stop(): Promise<void>;
}

export function fixture(name: string): Promise<string> {
	return Bun.file(join(fixtures, name)).text();
}

export const html = (body: string, status = 200) =>
	new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });

/** The canonical path of a playlist's page on a storefront. */
export const pagePath = (playlist: FakePlaylist, storefront = "au") =>
	`/${storefront}/playlist/${playlist.slug}/${playlist.id}`;

/**
 * As the site answered live: 200 at the canonical address; 301 to it for a wrong or missing slug
 * and an upper-cased storefront; 404 for an id it has no page for, and for a trailing slash.
 */
async function saved(request: RecordedRequest, origin: string): Promise<Response> {
	const path = /^\/([A-Za-z]{2})\/playlist\/(?:[^/]+\/)?([^/]+)$/.exec(request.path);
	const [, storefront = "", id = ""] = path ?? [];
	const playlist = Object.values(playlists).find((known) => known.id === id);
	if (request.method !== "GET" || !playlist) return html(await fixture("not-found.html"), 404);
	const canonical = pagePath(playlist, storefront.toLowerCase());
	if (request.path !== canonical) return Response.redirect(`${origin}${canonical}`, 301);
	return html(await fixture(playlist.fixture));
}

/** Starts the fake on a free local port. `routes` are tried in order before the saved pages. */
export function startFakeAppleMusic(routes: Route[] = []): FakeAppleMusic {
	const requests: RecordedRequest[] = [];
	const server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		async fetch(raw) {
			const url = new URL(raw.url);
			const request: RecordedRequest = {
				method: raw.method,
				path: url.pathname,
				search: url.search,
				headers: raw.headers,
			};
			requests.push(request);
			for (const route of routes) {
				const response = await route(request);
				if (response) return response;
			}
			return saved(request, url.origin);
		},
	});
	return { siteBase: server.url.origin, requests, stop: () => server.stop(true) };
}

/** A URL nothing listens on: the fake, started and stopped. */
export async function unreachableSiteBase(): Promise<string> {
	const fake = startFakeAppleMusic();
	await fake.stop();
	return fake.siteBase;
}

const element = /(<script type="application\/json" id="serialized-server-data">)(.*?)(<\/script>)/s;

/** The parts of a saved page's server data that tests rewrite. */
export interface SavedPage {
	intent: { $kind: string; contentDescriptor: { identifiers: { storeAdamID: string } } };
	data: {
		sections: { itemKind: string; items: Record<string, unknown>[] }[];
		nextIntent?: unknown;
	};
}

/** The items of a saved page's first section of one kind. */
export function itemsOf(page: SavedPage, itemKind: string): Record<string, unknown>[] {
	const section = page.data.sections.find((candidate) => candidate.itemKind === itemKind);
	if (!section) throw new Error(`The saved page has no ${itemKind} section`);
	return section.items;
}

/**
 * A saved page with its server data rewritten by `edit`, for the cases no saved page shows. Apple
 * writes every `<` in the element as a JSON escape, so the rewritten one does too.
 */
export async function editedPage(name: string, edit: (page: SavedPage) => void): Promise<string> {
	const saved = await fixture(name);
	const text = element.exec(saved)?.[2];
	if (text === undefined) throw new Error(`${name} has no serialized-server-data element`);
	const data = JSON.parse(text) as { data: [SavedPage] };
	edit(data.data[0]);
	const rewritten = JSON.stringify(data).replaceAll("<", "\\u003C");
	return saved.replace(element, (_, open: string, __, close: string) => open + rewritten + close);
}

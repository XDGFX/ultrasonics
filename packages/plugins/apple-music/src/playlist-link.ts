/** A shared playlist's address, in the parts its page request is rebuilt from. */
export interface PlaylistLink {
	/** Two letters, lower-cased. The catalogue a page shows depends on it. */
	storefront: string;
	/** Apple redirects a stale or missing slug, so keeping the pasted one saves a request. */
	slug?: string;
	/** `pl.…`, case kept: ids are case-sensitive. */
	id: string;
}

const site = /^https?:\/\/music\.apple\.com(?=[/?#]|$)/i;
const playlistPath = /^\/([A-Za-z]{2})\/playlist\/(?:([^/?#]+)\/)?(pl\.[A-Za-z0-9-]+)\/?$/;

/** The link a page's path names, or `undefined` when it isn't a shared playlist's. */
export function linkOfPath(path: string): PlaylistLink | undefined {
	const [, storefront, slug, id] = playlistPath.exec(path) ?? [];
	if (storefront === undefined || id === undefined) return undefined;
	const link = {
		storefront: storefront.toLowerCase(),
		...(slug === undefined ? {} : { slug }),
		id,
	};
	// A slug a URL parser reads as `.`, `..` or two segments would send the request somewhere else.
	const requested = playlistPath.exec(new URL(pathOf(link), "https://music.apple.com").pathname);
	const sameShape = requested?.[3] === id && (requested[2] === undefined) === (slug === undefined);
	return sameShape ? link : undefined;
}

/** The path of a playlist's page, with no query or fragment. */
export function pathOf(link: PlaylistLink): string {
	const slug = link.slug === undefined ? "" : `${link.slug}/`;
	return `/${link.storefront}/playlist/${slug}${link.id}`;
}

/** An entry's path and query when it is a `music.apple.com` address. */
function addressOf(entry: string): { path: string; query: string } | undefined {
	const host = site.exec(entry)?.[0];
	if (host === undefined) return undefined;
	const [beforeFragment = ""] = entry.slice(host.length).split("#", 1);
	const mark = beforeFragment.indexOf("?");
	return mark === -1
		? { path: beforeFragment, query: "" }
		: { path: beforeFragment.slice(0, mark), query: beforeFragment.slice(mark + 1) };
}

/** The playlist an entry links to, or `undefined` when it isn't a shared playlist's link. */
export function parsePlaylistLink(entry: string): PlaylistLink | undefined {
	const address = addressOf(entry);
	return address && linkOfPath(address.path);
}

/** What an entry that is no shared playlist's link is instead. */
export type OtherLink = "album" | "song" | "library" | "other";

const storefront = "(?:[A-Za-z]{2}/)?";
const albumPath = new RegExp(`^/${storefront}album/`);
const songPath = new RegExp(`^/${storefront}song/`);
/** A library playlist: under `/library`, or by its `p.` id wherever it sits. */
const libraryPath = new RegExp(
	`^/${storefront}(?:library/playlist/|playlist/(?:[^/]+/)?p\\.[^/]*/?$)`,
);

/** Sorts an entry `parsePlaylistLink` refused, so the user can be told what to paste instead. */
export function otherLinkOf(entry: string): OtherLink {
	const address = addressOf(entry);
	if (!address) return "other";
	if (songPath.test(address.path)) return "song";
	// A song's link on its album names the song in `i`.
	if (albumPath.test(address.path)) {
		return new URLSearchParams(address.query).has("i") ? "song" : "album";
	}
	return libraryPath.test(address.path) ? "library" : "other";
}

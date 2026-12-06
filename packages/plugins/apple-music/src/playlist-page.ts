import { z } from "zod";
import { layoutError, layoutFault } from "./apple-music-error.ts";

/** What the `serialized-server-data` element holds: `{ data: [page] }`. */
const ServerData = z.object({ data: z.tuple([z.unknown()], z.unknown()) });

/** An album's page has the same sections, so the intent is what tells a playlist's page apart. */
const Intent = z.object({
	intent: z.object({
		$kind: z.string(),
		contentDescriptor: z.object({ identifiers: z.object({ storeAdamID: z.string() }) }),
	}),
});

const Sections = z.object({
	data: z.object({
		sections: z.array(z.unknown()),
		/** Set when the track list was cut off; absent or null otherwise. */
		nextIntent: z.unknown().optional(),
	}),
});

const Section = z.object({
	itemKind: z.string(),
	items: z.array(z.unknown()).nullish().catch(undefined),
});

const Header = z.object({
	title: z.string(),
	trackCount: z.unknown().optional(),
	modalPresentationDescriptor: z
		.object({ paragraphText: z.string().nullish().catch(undefined) })
		.nullish()
		.catch(undefined),
});

/** The most songs a page holds. Apple's own count on the page is of the page, not the playlist. */
const pageLimit = 300;

/** What a playlist's page holds, before its track list is mapped to songs. */
export interface PlaylistPage {
	name: string;
	description?: string;
	/** The items of the track list, each still unread. */
	tracks: unknown[];
	/** The header counts no songs, as an empty playlist's would. */
	countsNoSongs: boolean;
	/** The playlist is longer than the page shows. */
	cutOff: boolean;
}

const openingTag = /<script(\s[^>]*)?>/gi;
const serverDataId =
	/\sid\s*=\s*(?:"serialized-server-data"|'serialized-server-data'|serialized-server-data(?=\s|$))/i;
const closingTag = /<\/script\s*>/gi;

/** The text of the `<script id="serialized-server-data">` element, whatever its attributes' order. */
function serverDataText(html: string): string | undefined {
	for (const tag of html.matchAll(openingTag)) {
		if (!serverDataId.test(tag[1] ?? "")) continue;
		const start = tag.index + tag[0].length;
		// Apple writes every `<` inside the element as a JSON escape, so the next `</script>` ends it.
		closingTag.lastIndex = start;
		const end = closingTag.exec(html);
		return end ? html.slice(start, end.index) : undefined;
	}
	return undefined;
}

function parseJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

/** Apple's editorial text carries `<b>` and `<i>`. */
const plainText = (marked: string) =>
	marked
		.replace(/<[^>]*>/g, "")
		.replace(/\s+/g, " ")
		.trim();

/**
 * Reads the page of the playlist `id` (spec #269, "Reading the page"), throwing the `layout` error
 * that names what is missing when the page isn't in the shape the saved pages have.
 */
export function readPlaylistPage(html: string, id: string): PlaylistPage {
	const text = serverDataText(html);
	if (text === undefined) throw layoutError(id, layoutFault.element);
	const json = parseJson(text);
	if (json === undefined) throw layoutError(id, layoutFault.json);
	const page = ServerData.safeParse(json).data?.data[0];

	const intent = Intent.safeParse(page).data?.intent;
	if (intent?.$kind !== "PlaylistDetailPageIntent") throw layoutError(id, layoutFault.intent);
	if (intent.contentDescriptor.identifiers.storeAdamID !== id) {
		throw layoutError(id, layoutFault.playlist);
	}

	const body = Sections.safeParse(page).data?.data;
	const sections = (body?.sections ?? []).flatMap(
		(section) => Section.safeParse(section).data ?? [],
	);
	const items = (itemKind: string) =>
		sections.find((section) => section.itemKind === itemKind)?.items ?? undefined;
	const header = Header.safeParse(items("containerDetailHeaderLockup")?.[0]).data;
	if (!header) throw layoutError(id, layoutFault.header);
	const name = header.title.trim();
	if (name === "") throw layoutError(id, layoutFault.title);

	const tracks = items("trackLockup") ?? [];
	const description = plainText(header.modalPresentationDescriptor?.paragraphText ?? "");
	return {
		name,
		...(description ? { description } : {}),
		tracks,
		countsNoSongs: header.trackCount === 0,
		// Whether a person's playlist past the limit sets `nextIntent` is unverified, so a full page
		// counts too (decision 11).
		cutOff: (body?.nextIntent ?? null) !== null || tracks.length >= pageLimit,
	};
}

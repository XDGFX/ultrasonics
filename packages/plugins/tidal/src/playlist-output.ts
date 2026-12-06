import type { Log, OutputResult, Playlist, PlaylistResult } from "@ultrasonics/plugin-sdk";
import { z } from "zod";
import { accountCountry } from "./account.ts";
import type { OutputSettings } from "./output-settings.ts";
import type { LinksLocation } from "./playlist-links.ts";
import { Targets } from "./playlist-target.ts";
import { plural } from "./plural.ts";
import { type TidalClient, TidalError } from "./tidal-client.ts";
import { TrackFinder } from "./track-match.ts";

/** Items per add or remove request, which is Tidal's limit. */
export const itemsPerWrite = 50;

/** The longest name and description `POST /playlists` takes, in characters. */
const nameLength = 250;
const descriptionLength = 500;

const Created = z.object({ data: z.object({ id: z.string().min(1) }) });

/** What an add left out, and why: `NOT_FOUND` for a track Tidal no longer offers. */
const Added = z.object({
	meta: z
		.object({
			skipped: z
				.array(z.object({ id: z.string(), type: z.string(), reason: z.string() }))
				.nullish(),
		})
		.nullish(),
});

/** A playlist item as `update` reads it: identifiers only, each occurrence with its `itemId`. */
const Item = z.object({
	id: z.string(),
	type: z.string(),
	meta: z.object({ itemId: z.string().min(1) }),
});
type Item = z.output<typeof Item>;

/** Everything one call of the output shares across its playlists. */
interface OutputCall {
	client: TidalClient;
	settings: OutputSettings;
	countryCode: string;
	targets: Targets;
	finder: TrackFinder;
	log: Log;
}

/** A song and the Tidal track it is. */
interface Match {
	position: number;
	trackId: string;
}

type Outcome = DistributiveOmit<PlaylistResult, "playlist">;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/**
 * Writes each playlist to Tidal inside its own error boundary (spec #265, "Run, per output call").
 * It throws only when Tidal can't be used at all: a refused token, or a rate limit past the call's
 * allowance.
 */
export async function writePlaylists(
	client: TidalClient,
	settings: OutputSettings,
	playlists: Playlist[],
	log: Log,
	linksLocation: LinksLocation,
): Promise<OutputResult> {
	const countryCode = await accountCountry(client);
	const targets = await Targets.load(client, countryCode, linksLocation, log);
	const finder = new TrackFinder(client, countryCode, log);
	const call: OutputCall = { client, settings, countryCode, targets, finder, log };
	const results: PlaylistResult[] = [];
	for (const [position, playlist] of playlists.entries()) {
		const outcome = await writeOne(call, playlist);
		results.push({ ...outcome, playlist: position } as PlaylistResult);
	}
	return { playlists: results };
}

async function writeOne(call: OutputCall, playlist: Playlist): Promise<Outcome> {
	const { log, targets } = call;
	if (playlist.songs.length === 0) {
		return { status: "skipped", code: "empty", message: `"${playlist.name}" has no songs` };
	}
	try {
		const target = await targets.resolve(playlist);
		if (target.kind === "ambiguous") {
			const message = `${target.count} of your Tidal playlists are called "${playlist.name}", so it was not written`;
			log.warn(message);
			return { status: "skipped", code: "ambiguous-playlist", message };
		}
		// Each track is written once, so "update" leaves the same playlist here as on Plex (#114).
		const matches: Match[] = [];
		const unmatched: number[] = [];
		const repeated: number[] = [];
		const seen = new Set<string>();
		for (const [position, trackId] of (await call.finder.find(playlist.songs)).entries()) {
			if (trackId === undefined) unmatched.push(position);
			else if (seen.has(trackId)) repeated.push(position);
			else matches.push({ position, trackId });
			if (trackId !== undefined) seen.add(trackId);
		}
		if (matches.length === 0) {
			const message = `Nothing in "${playlist.name}" matched a track on Tidal, so it was not written`;
			log.warn(message);
			return { status: "skipped", code: "no-matches", message };
		}

		let playlistId: string;
		let verb: string;
		let refused: number[];
		if (target.kind === "create") {
			playlistId = await create(call, playlist);
			refused = await addAll(call, playlistId, matches, "ADD");
			verb = "Created";
		} else if (call.settings.existing === "append") {
			playlistId = target.id;
			// Tidal leaves out what the playlist holds, so its items are never read (decision 9).
			refused = await addAll(call, playlistId, matches, "SKIP", () =>
				targets.link(playlist, playlistId),
			);
			verb = "Appended to";
		} else {
			playlistId = target.id;
			refused = await update(call, playlistId, matches, () => targets.link(playlist, playlistId));
			verb = "Updated";
		}
		await targets.link(playlist, playlistId);

		// A link outlives a rename on either side, so the two names can differ.
		const name = target.kind === "create" ? playlist.name : target.name;
		const from = name === playlist.name ? "" : ` from "${playlist.name}"`;
		log.info(
			`${verb} the Tidal playlist "${name}"${from}: ${matches.length + repeated.length} of ${plural(playlist.songs.length, "song", "songs")} matched`,
		);
		if (repeated.length > 0) {
			log.warn(
				`"${playlist.name}" repeats ${plural(repeated.length, "song", "songs")}, and each track is written once, so the repeats were not written`,
			);
		}
		if (refused.length > 0) {
			log.warn(
				`Tidal refused ${plural(refused.length, "track", "tracks")} of "${playlist.name}", which it may no longer offer`,
			);
		}
		return {
			status: "written",
			unmatched: [...unmatched, ...repeated, ...refused].sort((a, b) => a - b),
		};
	} catch (error) {
		if (error instanceof TidalError && error.code === "invalid-credentials") throw error;
		const reason = error instanceof Error ? error.message : String(error);
		log.error(`Could not write "${playlist.name}" to Tidal: ${reason}`);
		// Every later playlist would hit the same wall (decision 11).
		if (error instanceof TidalError && error.code === "rate-limited") throw error;
		return { status: "failed", code: "service-error", message: reason };
	}
}

/** The first `length` characters of `text`, counting a character outside the BMP as one. */
const cut = (text: string, length: number) => Array.from(text).slice(0, length).join("");

function chunks<T>(items: readonly T[], size: number): T[][] {
	const result: T[][] = [];
	for (let start = 0; start < items.length; start += size) {
		result.push(items.slice(start, start + size));
	}
	return result;
}

const itemsPath = (playlistId: string) =>
	`/playlists/${encodeURIComponent(playlistId)}/relationships/items`;

/**
 * Creates the user's playlist for `playlist`, holding nothing yet, and answers its id. It is
 * linked at once, so a failed add still leaves the new playlist known to the next run. The
 * description and access type are set here only, never on a playlist that exists.
 */
async function create(call: OutputCall, playlist: Playlist): Promise<string> {
	const attributes = {
		name: cut(playlist.name, nameLength),
		...(playlist.description === undefined
			? {}
			: { description: cut(playlist.description, descriptionLength) }),
		accessType: call.settings.visibility === "public" ? "PUBLIC" : "UNLISTED",
	};
	const created = await call.client.write("POST", Created, "/playlists", {
		data: { type: "playlists", attributes },
	});
	await call.targets.created(playlist, created.data.id);
	return created.data.id;
}

/**
 * Adds `matches` at the end of the playlist, at most {@link itemsPerWrite} a request, and answers
 * the positions of the songs Tidal wouldn't add. `afterFirst` runs once the first request is taken.
 */
async function addAll(
	call: OutputCall,
	playlistId: string,
	matches: Match[],
	onDuplicates: "ADD" | "SKIP",
	afterFirst?: () => Promise<void>,
): Promise<number[]> {
	const refused: number[] = [];
	for (const [index, batch] of chunks(matches, itemsPerWrite).entries()) {
		refused.push(...(await addBatch(call.client, playlistId, batch, onDuplicates)));
		if (index === 0) await afterFirst?.();
	}
	return refused;
}

/** A refusal of an add's content, rather than of the playlist: a `400` or `422`. */
const isAddRefusal = (error: unknown) =>
	error instanceof TidalError && (error.status === 400 || error.status === 422);

/**
 * Adds one batch and answers the positions of the songs Tidal wouldn't add: those it reports
 * `NOT_FOUND`, and, when it refuses the whole batch, each one it refuses on its own (spec #183,
 * decision 6). `ALREADY_PRESENT` is what `SKIP` asked for, not a refusal.
 */
async function addBatch(
	client: TidalClient,
	playlistId: string,
	batch: Match[],
	onDuplicates: "ADD" | "SKIP",
): Promise<number[]> {
	const add = async (matches: Match[]) => {
		const answer = await client.write("POST", Added, itemsPath(playlistId), {
			data: matches.map((match) => ({ type: "tracks", id: match.trackId })),
			meta: { onDuplicates },
		});
		const notFound = new Set(
			(answer.meta?.skipped ?? []).flatMap((skip) =>
				skip.reason === "NOT_FOUND" && skip.type === "tracks" ? [skip.id] : [],
			),
		);
		return matches.filter((match) => notFound.has(match.trackId)).map((match) => match.position);
	};
	try {
		return await add(batch);
	} catch (error) {
		if (!isAddRefusal(error)) throw error;
	}
	if (batch.length === 1) return batch.map((match) => match.position);
	const refused: number[] = [];
	for (const match of batch) {
		try {
			refused.push(...(await add([match])));
		} catch (error) {
			if (!isAddRefusal(error)) throw error;
			refused.push(match.position);
		}
	}
	return refused;
}

/**
 * Makes the playlist hold `matches` in order (decision 10): keeps the longest common prefix, adds
 * the rest of the source at the end, and only once every add is taken removes what followed the
 * prefix, by each occurrence's `itemId`. A failure at any point leaves every item the playlist had.
 * An unchanged playlist costs no write.
 */
async function update(
	call: OutputCall,
	playlistId: string,
	matches: Match[],
	afterFirst: () => Promise<void>,
): Promise<number[]> {
	const { data } = await call.client.all(itemsPath(playlistId), { countryCode: call.countryCode });
	const current: Item[] = data.map((raw) => {
		const item = Item.safeParse(raw);
		if (!item.success) {
			throw new TidalError(
				"service-error",
				`Tidal answered GET ${itemsPath(playlistId)} with an item ultrasonics can't remove`,
			);
		}
		return item.data;
	});
	let prefix = 0;
	while (
		prefix < current.length &&
		prefix < matches.length &&
		current[prefix]?.type === "tracks" &&
		current[prefix]?.id === matches[prefix]?.trackId
	) {
		prefix += 1;
	}
	const toAdd = matches.slice(prefix);
	const toRemove = current.slice(prefix);
	const refused = await addAll(call, playlistId, toAdd, "ADD", afterFirst);
	if (prefix === 0 && toRemove.length > 0 && refused.length === toAdd.length) {
		// Removing now would leave the playlist empty, so it keeps what it had.
		throw new TidalError(
			"service-error",
			"Tidal took none of its tracks, so it was left as it was",
		);
	}
	for (const batch of chunks(toRemove, itemsPerWrite)) {
		await call.client.write("DELETE", z.unknown(), itemsPath(playlistId), {
			data: batch.map((item) => ({
				type: item.type,
				id: item.id,
				meta: { itemId: item.meta.itemId },
			})),
		});
	}
	return refused;
}

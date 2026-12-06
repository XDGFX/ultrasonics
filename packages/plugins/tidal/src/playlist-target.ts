import type { Log, Playlist } from "@ultrasonics/plugin-sdk";
import { ownedAndCollaborative } from "./account.ts";
import { type LinksLocation, PlaylistLinks, sourceId } from "./playlist-links.ts";
import type { TidalClient } from "./tidal-client.ts";

/** Exact after trimming: ignoring case would merge "Gym" and "gym". */
const sameName = (a: string, b: string) => a.trim() === b.trim();

/** The Tidal playlist a source playlist is written to: an existing one, a new one, or none. */
export type Target =
	| { kind: "existing"; id: string; name: string }
	| { kind: "create" }
	| { kind: "ambiguous"; count: number };

/**
 * Picks each source playlist's Tidal playlist: by its own Tidal id, else by its link, else by its
 * name (spec #265, "Run, per output call"). A playlist linked to a source playlist of this applet,
 * or picked already this run, is never taken by name for another, as on Plex (#160).
 */
export class Targets {
	/** The playlists the user owns or collaborates on, by id, with their names. */
	readonly #names: Map<string, string>;
	readonly #taken: Set<string>;
	readonly #links: PlaylistLinks;
	readonly #log: Log;

	private constructor(names: Map<string, string>, links: PlaylistLinks, log: Log) {
		this.#names = names;
		this.#taken = links.linked();
		this.#links = links;
		this.#log = log;
	}

	static async load(
		client: TidalClient,
		countryCode: string,
		location: LinksLocation,
		log: Log,
	): Promise<Targets> {
		const playlists = await ownedAndCollaborative(client, countryCode);
		const names = new Map(playlists.map((playlist) => [playlist.id, playlist.attributes.name]));
		return new Targets(names, await PlaylistLinks.load(location, log), log);
	}

	/** The Tidal playlist for `playlist`, which no later source playlist takes by name this run. */
	async resolve(playlist: Playlist): Promise<Target> {
		const own = playlist.id.tidal;
		if (own !== undefined && this.#names.has(own)) return this.#take(own);
		const source = sourceId(playlist);
		const linked = source === undefined ? undefined : this.#links.get(source);
		if (source !== undefined && linked !== undefined) {
			if (this.#names.has(linked)) return this.#take(linked);
			this.#log.info(
				`"${playlist.name}" was linked to a Tidal playlist that is gone, so it is found by name`,
			);
			await this.#links.drop(source);
		}
		const named = [...this.#names]
			.filter(([id, candidate]) => sameName(candidate, playlist.name) && !this.#taken.has(id))
			.map(([id]) => id);
		const [only, ...others] = named;
		if (others.length > 0) return { kind: "ambiguous", count: named.length };
		return only === undefined ? { kind: "create" } : this.#take(only);
	}

	/** Records the playlist just created for `playlist`, warning when its name is now shared. */
	async created(playlist: Playlist, id: string): Promise<void> {
		this.#names.set(id, playlist.name);
		this.#taken.add(id);
		await this.link(playlist, id);
		const sharing = [...this.#names.values()].filter((other) =>
			sameName(other, playlist.name),
		).length;
		if (sharing > 1) {
			this.#log.warn(`${sharing} of your Tidal playlists are now called "${playlist.name}"`);
		}
	}

	/** Links `playlist` to the Tidal playlist it was written to, so later runs follow it there. */
	async link(playlist: Playlist, id: string): Promise<void> {
		const source = sourceId(playlist);
		if (source !== undefined) await this.#links.set(source, id);
	}

	#take(id: string): Target {
		this.#taken.add(id);
		return { kind: "existing", id, name: this.#names.get(id) ?? "" };
	}
}

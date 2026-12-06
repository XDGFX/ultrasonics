import type { Log, Playlist } from "@ultrasonics/plugin-sdk";
import { type LinksLocation, PlaylistLinks, sourceId } from "./playlist-links.ts";
import type { SubsonicClient, SubsonicPlaylist } from "./subsonic-client.ts";

/** The server's playlist a source playlist is written to: an existing one, a new one, or none. */
export type Target =
	| { kind: "existing"; id: string; name: string }
	| { kind: "create" }
	| { kind: "ambiguous"; count: number };

/**
 * Whether the connected user can write `playlist`. The owner is checked here because Gonic
 * answers a write to someone else's playlist with success and does nothing (spec #256, decision
 * 16). When the user's name or the owner is unknown, `readonly` alone decides.
 */
function isWritable(playlist: SubsonicPlaylist, username: string | undefined): boolean {
	if (playlist.readonly === true) return false;
	if (username === undefined || playlist.owner === undefined) return true;
	return playlist.owner.toLowerCase() === username.toLowerCase();
}

/**
 * Picks each source playlist's playlist on the server: by its own id there, else by its link,
 * else by its name (spec #256, "Finding the target playlist"). A playlist linked to a source
 * playlist of this applet, or picked already this run, is never taken by name for another.
 */
export class Targets {
	/** The playlists the user can write, by id, with their names, including those made this run. */
	readonly #names: Map<string, string>;
	readonly #taken: Set<string>;
	readonly #links: PlaylistLinks;
	readonly #idSpace: string;
	readonly #log: Log;

	private constructor(names: Map<string, string>, links: PlaylistLinks, idSpace: string, log: Log) {
		this.#names = names;
		this.#taken = links.linked();
		this.#links = links;
		this.#idSpace = idSpace;
		this.#log = log;
	}

	static async load(client: SubsonicClient, location: LinksLocation, log: Log): Promise<Targets> {
		const username = await client.username();
		const writable = (await client.playlists()).filter((playlist) =>
			isWritable(playlist, username),
		);
		const names = new Map(writable.map((playlist) => [playlist.id, playlist.name]));
		return new Targets(names, await PlaylistLinks.load(location, log), client.idSpace, log);
	}

	/** The playlist for `playlist`, which is linked to it and taken for this run. */
	async resolve(playlist: Playlist): Promise<Target> {
		const own = playlist.id[this.#idSpace];
		if (own !== undefined && this.#names.has(own)) return this.#take(playlist, own);
		const source = sourceId(playlist);
		const linked = source && this.#links.get(source);
		if (source && linked !== undefined) {
			if (this.#names.has(linked)) return this.#take(playlist, linked);
			this.#log.info(
				`"${playlist.name}" was linked to a Subsonic playlist that is gone or can't be written, so it is found by name`,
			);
			await this.#links.drop(source);
		}
		// Exact after trimming: ignoring case would merge "Gym" and "gym".
		const name = playlist.name.trim();
		const sameName = [...this.#names]
			.filter(([id, candidate]) => candidate.trim() === name && !this.#taken.has(id))
			.map(([id]) => id);
		const [only, ...others] = sameName;
		if (others.length > 0) return { kind: "ambiguous", count: sameName.length };
		return only === undefined ? { kind: "create" } : this.#take(playlist, only);
	}

	/** Records the playlist just created for `playlist`, warning when its name is now shared. */
	async created(playlist: Playlist, id: string): Promise<void> {
		this.#names.set(id, playlist.name);
		await this.#take(playlist, id);
		const name = playlist.name.trim();
		const sharing = [...this.#names.values()].filter((other) => other.trim() === name).length;
		if (sharing > 1) {
			this.#log.warn(`${sharing} of your Subsonic playlists are now called "${playlist.name}"`);
		}
	}

	async #take(playlist: Playlist, id: string): Promise<Target> {
		this.#taken.add(id);
		const source = sourceId(playlist);
		if (source) await this.#links.set(source, id);
		return { kind: "existing", id, name: this.#names.get(id) ?? playlist.name };
	}
}

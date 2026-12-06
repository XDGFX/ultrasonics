import type { Log, Playlist } from "@ultrasonics/plugin-sdk";
import { z } from "zod";
import { type LinksLocation, PlaylistLinks, sourceId } from "./playlist-links.ts";
import type { YouTubeClient } from "./youtube-client.ts";

/** The YouTube playlist a source playlist is written to: an existing one, a new one, or none. */
export type Target =
	| { kind: "existing"; id: string; name: string }
	| { kind: "create" }
	| { kind: "ambiguous"; count: number };

const Owned = z.object({ id: z.string(), snippet: z.object({ title: z.string() }).nullish() });

/**
 * Picks each source playlist's YouTube playlist among those the user owns: by its own YouTube id,
 * else by its link, else by its exact trimmed name (spec #262, "Run, per output call"). A playlist
 * linked to a source playlist of this applet, or picked already this run, is never taken by name for
 * another. Liked videos is never among them, so it is never a target.
 */
export class Targets {
	/** The playlists the user owns, by id, with their names. */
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

	static async load(client: YouTubeClient, location: LinksLocation, log: Log): Promise<Targets> {
		const owned = await client.all("/playlists", { part: "snippet", mine: "true" });
		const names = new Map(
			owned.flatMap((raw) => {
				const playlist = Owned.safeParse(raw).data;
				return playlist ? [[playlist.id, playlist.snippet?.title ?? ""] as const] : [];
			}),
		);
		return new Targets(names, await PlaylistLinks.load(location, log), log);
	}

	/** The YouTube playlist for `playlist`, which no later source playlist takes by name this run. */
	async resolve(playlist: Playlist): Promise<Target> {
		const own = playlist.id.youtube;
		if (own !== undefined && this.#names.has(own)) return this.#take(own);
		const source = sourceId(playlist);
		const linked = source === undefined ? undefined : this.#links.get(source);
		if (source !== undefined && linked !== undefined) {
			if (this.#names.has(linked)) return this.#take(linked);
			this.#log.info(
				`"${playlist.name}" was linked to a YouTube playlist that is gone, so it is found by name`,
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
		return only === undefined ? { kind: "create" } : this.#take(only);
	}

	/** Records the playlist just created for `playlist`, warning when its name is now shared. */
	async created(playlist: Playlist, id: string): Promise<void> {
		this.#names.set(id, playlist.name);
		this.#taken.add(id);
		await this.link(playlist, id);
		const name = playlist.name.trim();
		const sharing = [...this.#names.values()].filter((other) => other.trim() === name).length;
		if (sharing > 1) {
			this.#log.warn(`${sharing} of your YouTube playlists are now called "${playlist.name}"`);
		}
	}

	/** Links `playlist` to the YouTube playlist it was written to, so later runs follow it there. */
	async link(playlist: Playlist, id: string): Promise<void> {
		const source = sourceId(playlist);
		if (source !== undefined) await this.#links.set(source, id);
	}

	#take(id: string): Target {
		this.#taken.add(id);
		return { kind: "existing", id, name: this.#names.get(id) ?? "" };
	}
}

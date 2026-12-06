import type { JsonObject } from "@ultrasonics/db";
import type { InstanceMapping, Mapping } from "../mapping.ts";
import { code } from "../report.ts";

/** The report's notes, shared with the tests. */
export const notes = {
	filter: (pattern: string) =>
		`Its Spotify input read only the playlists matching v1's filter ${code(pattern)}. v2 chooses Spotify playlists by link, so none is chosen yet: paste the links of the playlists you want before enabling it.`,
} as const;

/** v1's runtime default for a blank saved-songs title, kept so an imported applet names it the same. */
const V1_SAVED_TITLE = "Spotify Saved Songs";

/** Why an applet is skipped; it names no setting's value, since the report prints it. */
export const UNKNOWN_MODE = "Its Spotify input reads neither playlists nor saved songs.";

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/**
 * v2's input has nowhere to put an include pattern, and the importer can't read the user's
 * playlists to turn one into links, so a filtered input imports with none chosen and its form
 * opens asking for them (spec #183, decision 7).
 */
function inputOf(v1: JsonObject): InstanceMapping {
	if (v1.mode === "saved") {
		return { settings: { source: "liked", name: text(v1.playlist_title) || V1_SAVED_TITLE } };
	}
	// Before 0.2 the input had no mode and read playlists.
	if (v1.mode !== undefined && v1.mode !== "playlists") throw new Error(UNKNOWN_MODE);
	const pattern = typeof v1.filter === "string" ? v1.filter : "";
	if (pattern.trim() === "") return { settings: { source: "all" } };
	return { settings: { source: "chosen", playlists: "" }, notes: [notes.filter(pattern)] };
}

const EXISTING: Record<string, "append" | "update"> = { Append: "append", Update: "update" };

/**
 * `created_playlists` was one preference for the whole v1 plugin, and v2 asks each output, so
 * every output takes a copy (spec #183, decision 2). Never chosen, it creates private playlists.
 */
function outputOf(v1: JsonObject, v1Persistent: JsonObject | undefined): InstanceMapping {
	// Before 0.3 the output had no such setting and only ever appended.
	const existing = v1.existing_playlists ?? "Append";
	return {
		settings: {
			existing: typeof existing === "string" ? (EXISTING[existing] ?? existing) : existing,
			visibility: v1Persistent?.created_playlists === "Public" ? "public" : "private",
		},
	};
}

/**
 * v1's `spotify`, input and output, as v2's (spec #183, "v1 import mapping"). There is no
 * `persistent`: `fuzzy_ratio` has no v2 equivalent, and `auth` was issued to the dead proxy's app.
 */
export const spotifyMapping: Mapping = {
	plugin: "spotify",
	accepts: (name) => name === "spotify",
	setup: { reconnect: "Spotify" },
	instance: (component, v1, v1Persistent) =>
		component === "inputs" ? inputOf(v1) : outputOf(v1, v1Persistent),
};

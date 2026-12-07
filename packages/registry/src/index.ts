import type { PluginRegistry } from "@ultrasonics/plugin-sdk";

// Each `path` is resolved here, where the package is a dependency: under isolated installs the bare
// specifier resolves from nowhere else (docs/research/worker-executor-preflight.md §8).
/** Every official plugin, by name (ADR-0012 §4). */
export const officialPlugins = {
	"apple-music": {
		path: import.meta.resolve("@ultrasonics/plugin-apple-music"),
		load: () => import("@ultrasonics/plugin-apple-music"),
	},
	"custom-file": {
		path: import.meta.resolve("@ultrasonics/plugin-custom-file"),
		load: () => import("@ultrasonics/plugin-custom-file"),
	},
	deezer: {
		path: import.meta.resolve("@ultrasonics/plugin-deezer"),
		load: () => import("@ultrasonics/plugin-deezer"),
	},
	"folder-export": {
		path: import.meta.resolve("@ultrasonics/plugin-folder-export"),
		load: () => import("@ultrasonics/plugin-folder-export"),
	},
	"itunes-library": {
		path: import.meta.resolve("@ultrasonics/plugin-itunes-library"),
		load: () => import("@ultrasonics/plugin-itunes-library"),
	},
	lastfm: {
		path: import.meta.resolve("@ultrasonics/plugin-lastfm"),
		load: () => import("@ultrasonics/plugin-lastfm"),
	},
	"local-music-database": {
		path: import.meta.resolve("@ultrasonics/plugin-local-music-database"),
		load: () => import("@ultrasonics/plugin-local-music-database"),
	},
	"local-playlists": {
		path: import.meta.resolve("@ultrasonics/plugin-local-playlists"),
		load: () => import("@ultrasonics/plugin-local-playlists"),
	},
	"log-tracks": {
		path: import.meta.resolve("@ultrasonics/plugin-log-tracks"),
		load: () => import("@ultrasonics/plugin-log-tracks"),
	},
	"playlist-merger": {
		path: import.meta.resolve("@ultrasonics/plugin-playlist-merger"),
		load: () => import("@ultrasonics/plugin-playlist-merger"),
	},
	plex: {
		path: import.meta.resolve("@ultrasonics/plugin-plex"),
		load: () => import("@ultrasonics/plugin-plex"),
	},
	spotify: {
		path: import.meta.resolve("@ultrasonics/plugin-spotify"),
		load: () => import("@ultrasonics/plugin-spotify"),
	},
	subsonic: {
		path: import.meta.resolve("@ultrasonics/plugin-subsonic"),
		load: () => import("@ultrasonics/plugin-subsonic"),
	},
	tidal: {
		path: import.meta.resolve("@ultrasonics/plugin-tidal"),
		load: () => import("@ultrasonics/plugin-tidal"),
	},
	"webhook-output": {
		path: import.meta.resolve("@ultrasonics/plugin-webhook-output"),
		load: () => import("@ultrasonics/plugin-webhook-output"),
	},
	youtube: {
		path: import.meta.resolve("@ultrasonics/plugin-youtube"),
		load: () => import("@ultrasonics/plugin-youtube"),
	},
} as const satisfies PluginRegistry;

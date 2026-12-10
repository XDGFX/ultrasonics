import { posix, resolve, win32 } from "node:path";

export interface DataFolderOptions {
	platform: NodeJS.Platform;
	env: Record<string, string | undefined>;
	/** The user's home folder. */
	home: string;
}

/**
 * Where the desktop app keeps its data: `DATA_DIR` when set, otherwise the OS's per-user app data
 * folder, so the database, the key file and the log survive the app being moved or replaced.
 */
export function dataFolder({ platform, env, home }: DataFolderOptions): string {
	const configured = env.DATA_DIR?.trim();
	if (configured) return resolve(configured);
	if (platform === "win32") {
		return win32.join(
			env.LOCALAPPDATA?.trim() || win32.join(home, "AppData", "Local"),
			"ultrasonics",
		);
	}
	if (platform === "darwin")
		return posix.join(home, "Library", "Application Support", "ultrasonics");
	// The XDG spec says a relative value is invalid and to be ignored.
	const xdg = env.XDG_DATA_HOME?.trim();
	return posix.join(
		xdg && posix.isAbsolute(xdg) ? xdg : posix.join(home, ".local", "share"),
		"ultrasonics",
	);
}

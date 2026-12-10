import type { Logger } from "@ultrasonics/server";

/** Starts `command` with no console window, as `Bun.spawn` does; throws if it can't be found. */
export type Spawn = (command: string[]) => { exited: Promise<number> };

/** The command that opens `url` in the user's browser. */
export function openerFor(platform: NodeJS.Platform, url: string): string[] {
	// A GUI program, so no console flashes up the way `cmd /c start` would.
	if (platform === "win32") return ["rundll32", "url.dll,FileProtocolHandler", url];
	if (platform === "darwin") return ["open", url];
	return ["xdg-open", url];
}

/**
 * Opens `url` in the browser without waiting for it. A missing or failing opener, common on a
 * Linux box with no desktop, is logged with the address to open by hand, and the app carries on.
 */
export function openBrowser(
	url: string,
	{ platform, spawn, logger }: { platform: NodeJS.Platform; spawn: Spawn; logger: Logger },
): void {
	const command = openerFor(platform, url);
	const failed = () =>
		logger.warn(`Couldn't open a browser with ${command[0]}; open ${url} yourself`);
	try {
		void spawn(command).exited.then((code) => {
			if (code !== 0) failed();
		}, failed);
	} catch {
		failed();
	}
}

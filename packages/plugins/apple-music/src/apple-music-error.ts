/**
 * Why a playlist could not be read. `unavailable`: Apple Music has no shared playlist there (a
 * 404). `layout`: the page was read but isn't laid out the way this plugin reads it.
 * `unreachable`: no answer at all. `service-error`: any other answer.
 */
export type AppleMusicErrorCode = "unavailable" | "layout" | "unreachable" | "service-error";

export class AppleMusicError extends Error {
	constructor(
		readonly code: AppleMusicErrorCode,
		message: string,
	) {
		super(message);
		this.name = "AppleMusicError";
	}
}

/** What a page can lack, as the `layout` error names it. */
export const layoutFault = {
	element: "it has no serialized-server-data element",
	json: "its server data isn't valid JSON",
	intent: "it isn't a playlist's page",
	playlist: "it is another playlist's page",
	header: "it has no playlist header",
	title: "its header has no title",
	songs: "no song could be read from its track list",
} as const;
export type LayoutFault = (typeof layoutFault)[keyof typeof layoutFault];

/**
 * The error for a page that was read but can't be understood. It fails the run: the plugin is out
 * of date, every playlist would fail alike, and passing on nothing could empty an output's
 * playlist (spec #269, decisions 6 and 7).
 */
export function layoutError(playlistId: string, fault: LayoutFault): AppleMusicError {
	return new AppleMusicError(
		"layout",
		`Apple Music's page for the playlist ${playlistId} isn't laid out the way this version of ultrasonics reads it (${fault}). Apple has probably changed its site. Update ultrasonics, and if you are on the newest version, report it at https://github.com/XDGFX/ultrasonics/issues.`,
	);
}

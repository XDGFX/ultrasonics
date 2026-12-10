// What the Windows tray's window procedure does with each message, kept free of `bun:ffi` so it is
// tested on every OS. The worker in `windows-tray-worker.ts` carries the actions out.

/** The Win32 messages the tray's window handles. */
export const WM = {
	NULL: 0x0000,
	DESTROY: 0x0002,
	CLOSE: 0x0010,
	QUERYENDSESSION: 0x0011,
	ENDSESSION: 0x0016,
	COMMAND: 0x0111,
	LBUTTONDBLCLK: 0x0203,
	RBUTTONUP: 0x0205,
} as const;

const WM_APP = 0x8000;
/** What the shell sends the window for a mouse event on the icon; the event is in `lParam`. */
export const WM_TRAY_ICON = WM_APP + 1;
/** What the main thread posts to remove the icon and close the window. */
export const WM_TRAY_STOP = WM_APP + 2;

/** The menu items' command identifiers, which `WM_COMMAND` carries in `wParam`'s low word. */
export const MENU_OPEN = 1;
export const MENU_EXIT = 2;

export const MENU_OPEN_LABEL = "Open ultrasonics";
export const MENU_EXIT_LABEL = "Exit ultrasonics";
export const TOOLTIP = "ultrasonics";

/** The window's class name, which the smoke test finds the window by. */
export const TRAY_WINDOW_CLASS = "UltrasonicsTrayWindow";

/** How long signing out or shutting down waits for the drain: what Windows allows an app. */
export const END_SESSION_HOLD_MS = 5_000;

/** Logged once the icon is in the notification area. */
export const TRAY_ICON_ADDED = "The notification-area icon is up";

export type TrayAction =
	| "show-menu"
	| "open"
	| "exit"
	| "add-icon-again"
	| "allow-end-session"
	| "end-session"
	| "stop"
	| "ignore"
	| "default";

/**
 * What the window does with `message`. `taskbarCreated` is the number Windows assigned the
 * `TaskbarCreated` broadcast, which Explorer sends after a restart.
 */
export function trayAction(
	message: number,
	wParam: bigint,
	lParam: bigint,
	taskbarCreated: number,
): TrayAction {
	// 0 is RegisterWindowMessageW's failure, and also WM_NULL.
	if (taskbarCreated !== 0 && message === taskbarCreated) return "add-icon-again";
	switch (message) {
		case WM_TRAY_ICON: {
			const event = Number(lParam & 0xffffn);
			if (event === WM.RBUTTONUP) return "show-menu";
			if (event === WM.LBUTTONDBLCLK) return "open";
			return "ignore";
		}
		case WM.COMMAND: {
			const command = Number(wParam & 0xffffn);
			if (command === MENU_OPEN) return "open";
			if (command === MENU_EXIT) return "exit";
			return "default";
		}
		// Left to the default, this would destroy the window and orphan the icon; `taskkill` sends it.
		case WM.CLOSE:
			return "exit";
		case WM.QUERYENDSESSION:
			return "allow-end-session";
		case WM.ENDSESSION:
			return wParam === 0n ? "ignore" : "end-session";
		case WM_TRAY_STOP:
			return "stop";
		default:
			return "default";
	}
}

/** What the worker tells the main thread. */
export type TrayEvent =
	| { type: "ready"; hwnd: number; iconAdded: boolean }
	| { type: "icon-added-again"; iconAdded: boolean }
	| { type: "menu"; open: boolean }
	| { type: "open" }
	| { type: "exit" }
	| { type: "end-session" }
	| { type: "stopped"; iconRemoved: boolean }
	| { type: "failed"; message: string };

/** What the main thread sends the worker to start it. */
export interface TrayStart {
	/** One `Int32`, set to 1 by the main thread once it has drained, which ends the session hold. */
	drained: SharedArrayBuffer;
}

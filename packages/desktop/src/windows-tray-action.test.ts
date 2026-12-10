import { expect, test } from "bun:test";
import {
	MENU_EXIT,
	MENU_OPEN,
	type TrayAction,
	trayAction,
	WM,
	WM_TRAY_ICON,
	WM_TRAY_STOP,
} from "./windows-tray-action.ts";

/** A number Windows might assign `TaskbarCreated`: registered messages are 0xC000 to 0xFFFF. */
const TASKBAR_CREATED = 0xc123;

test.each<[string, number, bigint, bigint, TrayAction]>([
	["a right-click on the icon", WM_TRAY_ICON, 1n, BigInt(WM.RBUTTONUP), "show-menu"],
	["a double-click on the icon", WM_TRAY_ICON, 1n, BigInt(WM.LBUTTONDBLCLK), "open"],
	["any other mouse event on the icon", WM_TRAY_ICON, 1n, 0x0200n, "ignore"],
	["Open ultrasonics", WM.COMMAND, BigInt(MENU_OPEN), 0n, "open"],
	["Exit ultrasonics", WM.COMMAND, BigInt(MENU_EXIT), 0n, "exit"],
	// The high word is the notification code: 0 from a menu, 1 from an accelerator.
	["Exit ultrasonics with a high word", WM.COMMAND, (1n << 16n) | BigInt(MENU_EXIT), 0n, "exit"],
	["a command that isn't the menu's", WM.COMMAND, 99n, 0n, "default"],
	["a close, as taskkill sends", WM.CLOSE, 0n, 0n, "exit"],
	["the session asking to end", WM.QUERYENDSESSION, 0n, 0n, "allow-end-session"],
	["the session ending", WM.ENDSESSION, 1n, 0n, "end-session"],
	["the session not ending after all", WM.ENDSESSION, 0n, 0n, "ignore"],
	["Explorer restarting", TASKBAR_CREATED, 0n, 0n, "add-icon-again"],
	["the main thread stopping the tray", WM_TRAY_STOP, 0n, 0n, "stop"],
	["anything else", WM.NULL, 0n, 0n, "default"],
])("%s", (_what, message, wParam, lParam, action) => {
	expect(trayAction(message, wParam, lParam, TASKBAR_CREATED)).toBe(action);
});

test("with TaskbarCreated unregistered (0), WM_NULL is still left to the default", () => {
	expect(trayAction(WM.NULL, 0n, 0n, 0)).toBe("default");
});

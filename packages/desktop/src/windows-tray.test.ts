// The tray's FFI half, against the real Win32 window in its worker. It needs Windows, so it skips
// elsewhere; the `windows` CI job runs it. No one clicks: each click is the message Windows would send.

import { dlopen, type Pointer, ptr } from "bun:ffi";
import { afterEach, describe, expect, test } from "bun:test";
import type { Logger } from "@ultrasonics/server";
import type { Tray } from "./tray.ts";
import {
	END_SESSION_REASON,
	EXIT_REASON,
	SOURCE_TRAY_WORKER,
	windowsTray,
} from "./windows-tray.ts";
import {
	MENU_EXIT,
	MENU_OPEN,
	TRAY_ICON_ADDED,
	TRAY_WINDOW_CLASS,
	WM,
	WM_TRAY_ICON,
} from "./windows-tray-action.ts";

const wide = (text: string) => Buffer.from(`${text}\0`, "utf16le");

const user32 = () =>
	dlopen("user32.dll", {
		FindWindowW: { args: ["ptr", "ptr"], returns: "ptr" },
		PostMessageW: { args: ["ptr", "u32", "u64", "i64"], returns: "i32" },
		SendMessageW: { args: ["ptr", "u32", "u64", "i64"], returns: "i64" },
		RegisterWindowMessageW: { args: ["ptr"], returns: "u32" },
	}).symbols;

async function eventually(what: string, check: () => boolean, ms = 5_000): Promise<void> {
	const deadline = Date.now() + ms;
	while (!check()) {
		if (Date.now() > deadline) throw new Error(`waited ${ms} ms for ${what}`);
		await Bun.sleep(10);
	}
}

/** A tray from source, recording what it logs and what it asks of the app. */
function startTray() {
	const lines: string[] = [];
	const record = (message: string) => void lines.push(message);
	const logger: Logger = { debug: record, info: record, warn: record, error: record };
	const opened: number[] = [];
	const exits: string[] = [];
	const tray = windowsTray({ workerEntry: SOURCE_TRAY_WORKER, logger });
	tray.start({ onOpen: () => void opened.push(1), onExit: (reason) => void exits.push(reason) });
	running.push(tray);
	return { tray, lines, opened, exits };
}

let running: Tray[] = [];
afterEach(async () => {
	await Promise.all(running.map((tray) => tray.stop()));
	running = [];
});

describe.skipIf(process.platform !== "win32")("the Windows tray, on Windows", () => {
	const win = process.platform === "win32" ? user32() : undefined;
	// bun-types widens a `ptr` return with `bigint`; Bun returns a number.
	const findWindow = () =>
		(win?.FindWindowW(ptr(wide(TRAY_WINDOW_CLASS)), null) ?? null) as Pointer | null;
	const post = (window: Pointer, message: number, wParam: number, lParam: number) =>
		win?.PostMessageW(window, message, wParam, lParam);

	async function windowOf(lines: string[]): Promise<Pointer> {
		await eventually("the icon", () => lines.includes(TRAY_ICON_ADDED));
		const window = findWindow();
		if (window === null) throw new Error(`no window of class ${TRAY_WINDOW_CLASS}`);
		return window;
	}

	test("adds the icon, passes the menu, a double-click and Explorer restarting on, and removes it all on stop", async () => {
		const { tray, lines, opened, exits } = startTray();
		const window = await windowOf(lines);

		post(window, WM.COMMAND, MENU_OPEN, 0);
		await eventually("Open", () => opened.length === 1);
		post(window, WM_TRAY_ICON, 1, WM.LBUTTONDBLCLK);
		await eventually("the double-click", () => opened.length === 2);
		post(window, WM.COMMAND, MENU_EXIT, 0);
		await eventually("Exit", () => exits.length === 1);
		expect(exits).toEqual([EXIT_REASON]);

		expect(Number(win?.SendMessageW(window, WM.QUERYENDSESSION, 0, 0))).toBe(1);
		const taskbarCreated = win?.RegisterWindowMessageW(ptr(wide("TaskbarCreated"))) ?? 0;
		post(window, taskbarCreated, 0, 0);
		await eventually("the icon again", () =>
			lines.includes(`${TRAY_ICON_ADDED} again, after Explorer restarted`),
		);

		await tray.stop();
		expect(lines).toContain("The notification-area icon is removed");
		expect(findWindow()).toBeNull();
	}, 15_000);

	test("while the real menu is open, the server answers within 1 second; stopping closes the menu", async () => {
		using server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("ok") });
		const { tray, lines } = startTray();
		const window = await windowOf(lines);

		post(window, WM_TRAY_ICON, 1, WM.RBUTTONUP);
		await eventually("the menu", () => lines.includes("The notification-area menu is open"));
		const asked = performance.now();
		const response = await fetch(server.url);
		expect(await response.text()).toBe("ok");
		expect(performance.now() - asked).toBeLessThan(1_000);
		expect(lines).not.toContain("The notification-area menu is closed");

		await tray.stop();
		expect(lines).toContain("The notification-area menu is closed");
		expect(lines).toContain("The notification-area icon is removed");
	}, 15_000);

	test("the session ending stops the app, and holds the window until the stop", async () => {
		const { tray, lines, opened, exits } = startTray();
		const window = await windowOf(lines);

		post(window, WM.ENDSESSION, 1, 0);
		await eventually("the end of the session", () => exits.length === 1);
		expect(exits).toEqual([END_SESSION_REASON]);
		post(window, WM.COMMAND, MENU_OPEN, 0);
		await Bun.sleep(300);
		expect(opened).toEqual([]);

		await tray.stop();
		expect(lines).toContain("The notification-area icon is removed");
	}, 15_000);
});

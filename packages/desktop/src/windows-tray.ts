import { dlopen, type Pointer } from "bun:ffi";
import type { Logger } from "@ultrasonics/server";
import type { Tray, TrayHandlers } from "./tray.ts";
import {
	TRAY_ICON_ADDED,
	type TrayEvent,
	type TrayStart,
	WM_TRAY_STOP,
} from "./windows-tray-action.ts";

/** How long a stop waits for the worker to start, then to remove the icon, before giving up on it. */
export const TRAY_STOP_WAIT_MS = 2_000;

/** The worker module, when running from source; the compiled build passes its bundled one. */
export const SOURCE_TRAY_WORKER = new URL("./windows-tray-worker.ts", import.meta.url).href;

/** The menu items' reasons, as `gracefulStop` logs them. */
export const EXIT_REASON = "Exit ultrasonics";
export const END_SESSION_REASON = "the end of the Windows session";

/**
 * The Windows notification-area icon. The worker at `workerEntry` owns the window and the icon; this
 * side passes its events on and asks it to stop with a posted message, which reaches the window even
 * while its menu is open.
 */
export function windowsTray({
	workerEntry,
	logger,
}: {
	workerEntry: string;
	logger: Logger;
}): Tray {
	const drained = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
	let worker: Worker | undefined;
	let markReady: (window: number | undefined) => void = () => {};
	const ready = new Promise<number | undefined>((done) => {
		markReady = done;
	});
	let markStopped: () => void = () => {};
	const stopped = new Promise<void>((done) => {
		markStopped = done;
	});
	const failed = (problem: string) => {
		logger.error(`The notification-area icon failed: ${problem}`);
		markReady(undefined);
		markStopped();
	};

	const handle = (event: TrayEvent, handlers: TrayHandlers) => {
		switch (event.type) {
			case "ready":
				if (event.iconAdded) logger.info(TRAY_ICON_ADDED);
				else logger.warn("Windows wouldn't add the notification-area icon");
				markReady(event.hwnd);
				return;
			case "icon-added-again":
				if (event.iconAdded) logger.info(`${TRAY_ICON_ADDED} again, after Explorer restarted`);
				else
					logger.warn("Windows wouldn't add the notification-area icon after Explorer restarted");
				return;
			case "menu":
				logger.debug(`The notification-area menu is ${event.open ? "open" : "closed"}`);
				return;
			case "open":
				handlers.onOpen();
				return;
			case "exit":
				handlers.onExit(EXIT_REASON);
				return;
			case "end-session":
				handlers.onExit(END_SESSION_REASON);
				return;
			case "stopped":
				logger.debug(
					event.iconRemoved
						? "The notification-area icon is removed"
						: "Windows wouldn't remove the notification-area icon",
				);
				markStopped();
				return;
			case "failed":
				failed(event.message);
				return;
		}
	};

	let stopping: Promise<void> | undefined;
	const stop = async () => {
		if (worker === undefined) return;
		// Ends a sign-out's hold, so the window can see the stop.
		const flag = new Int32Array(drained);
		Atomics.store(flag, 0, 1);
		Atomics.notify(flag, 0);
		const window = await Promise.race([ready, Bun.sleep(TRAY_STOP_WAIT_MS)]);
		if (typeof window !== "number") return;
		try {
			postMessage(window as Pointer, WM_TRAY_STOP);
		} catch (error) {
			logger.error("Couldn't ask the notification-area icon to stop:", error);
			return;
		}
		await Promise.race([stopped, Bun.sleep(TRAY_STOP_WAIT_MS)]);
	};

	return {
		start(handlers) {
			worker = new Worker(workerEntry);
			worker.onmessage = (event: MessageEvent<TrayEvent>) => handle(event.data, handlers);
			worker.onerror = (event) => failed(event.message);
			worker.postMessage({ drained } satisfies TrayStart);
		},
		stop() {
			stopping ??= stop();
			return stopping;
		},
	};
}

const openUser32 = () =>
	dlopen("user32.dll", {
		PostMessageW: { args: ["ptr", "u32", "u64", "i64"], returns: "i32" },
	}).symbols;
let user32: ReturnType<typeof openUser32> | undefined;

/** Posts `message` to `window`, which another thread owns. */
function postMessage(window: Pointer, message: number): void {
	user32 ??= openUser32();
	if (user32.PostMessageW(window, message, 0, 0) === 0) throw new Error("PostMessageW failed");
}

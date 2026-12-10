// The Windows notification-area icon, run in its own Worker so an open menu blocks only this thread
// (ADR-0045 §7). A Win32 window belongs to the thread that creates it, so this worker owns the
// window, the icon, the menu and the message pump. The struct layouts are x64's.
import { dlopen, JSCallback, type Pointer, ptr } from "bun:ffi";
import {
	END_SESSION_HOLD_MS,
	MENU_EXIT,
	MENU_EXIT_LABEL,
	MENU_OPEN,
	MENU_OPEN_LABEL,
	TOOLTIP,
	TRAY_WINDOW_CLASS,
	type TrayEvent,
	type TrayStart,
	trayAction,
	WM,
	WM_TRAY_ICON,
} from "./windows-tray-action.ts";

declare const self: Worker;

const wide = (text: string) => Buffer.from(`${text}\0`, "utf16le");

const user32 = dlopen("user32.dll", {
	RegisterClassExW: { args: ["ptr"], returns: "u16" },
	UnregisterClassW: { args: ["ptr", "ptr"], returns: "i32" },
	CreateWindowExW: {
		args: ["u32", "ptr", "ptr", "u32", "i32", "i32", "i32", "i32", "ptr", "ptr", "ptr", "ptr"],
		returns: "ptr",
	},
	DestroyWindow: { args: ["ptr"], returns: "i32" },
	DefWindowProcW: { args: ["ptr", "u32", "u64", "i64"], returns: "i64" },
	GetMessageW: { args: ["ptr", "ptr", "u32", "u32"], returns: "i32" },
	TranslateMessage: { args: ["ptr"], returns: "i32" },
	DispatchMessageW: { args: ["ptr"], returns: "i64" },
	PostMessageW: { args: ["ptr", "u32", "u64", "i64"], returns: "i32" },
	PostQuitMessage: { args: ["i32"], returns: "void" },
	RegisterWindowMessageW: { args: ["ptr"], returns: "u32" },
	CreatePopupMenu: { args: [], returns: "ptr" },
	AppendMenuW: { args: ["ptr", "u32", "u64", "ptr"], returns: "i32" },
	DestroyMenu: { args: ["ptr"], returns: "i32" },
	TrackPopupMenu: { args: ["ptr", "u32", "i32", "i32", "i32", "ptr", "ptr"], returns: "i32" },
	EndMenu: { args: [], returns: "i32" },
	SetForegroundWindow: { args: ["ptr"], returns: "i32" },
	GetCursorPos: { args: ["ptr"], returns: "i32" },
	LoadIconW: { args: ["ptr", "u64"], returns: "ptr" },
	DestroyIcon: { args: ["ptr"], returns: "i32" },
}).symbols;
const shell32 = dlopen("shell32.dll", {
	Shell_NotifyIconW: { args: ["u32", "ptr"], returns: "i32" },
	ExtractIconExW: { args: ["ptr", "i32", "ptr", "ptr", "u32"], returns: "u32" },
}).symbols;
const kernel32 = dlopen("kernel32.dll", {
	GetModuleHandleW: { args: ["ptr"], returns: "ptr" },
}).symbols;

const NIM_ADD = 0;
const NIM_DELETE = 2;
const NIF_MESSAGE = 0x1;
const NIF_ICON = 0x2;
const NIF_TIP = 0x4;
const MF_STRING = 0x0;
const MF_SEPARATOR = 0x800;
const TPM_RIGHTBUTTON = 0x2;
const IDI_APPLICATION = 32512;
const ICON_ID = 1;

const post = (event: TrayEvent) => self.postMessage(event);

/** Adds the icon and runs the message pump until told to stop, then cleans up. */
function run({ drained }: TrayStart): void {
	const hold = new Int32Array(drained);
	const instance = kernel32.GetModuleHandleW(null);
	const className = wide(TRAY_WINDOW_CLASS);
	const taskbarCreated = user32.RegisterWindowMessageW(ptr(wide("TaskbarCreated")));

	// The exe's own icon, which `--windows-icon` set; Windows' stock one if it has none.
	const extracted = new BigUint64Array(1);
	const found = shell32.ExtractIconExW(ptr(wide(process.execPath)), 0, null, ptr(extracted), 1);
	const ownIcon = found > 0 && extracted[0] ? (Number(extracted[0]) as Pointer) : null;
	const icon = ownIcon ?? user32.LoadIconW(null, IDI_APPLICATION);

	const menu = user32.CreatePopupMenu();
	user32.AppendMenuW(menu, MF_STRING, MENU_OPEN, ptr(wide(MENU_OPEN_LABEL)));
	user32.AppendMenuW(menu, MF_SEPARATOR, 0, null);
	user32.AppendMenuW(menu, MF_STRING, MENU_EXIT, ptr(wide(MENU_EXIT_LABEL)));

	// NOTIFYICONDATAW: 976 bytes.
	const iconData = Buffer.alloc(976);
	iconData.writeUInt32LE(iconData.byteLength, 0);
	iconData.writeUInt32LE(ICON_ID, 16);
	iconData.writeUInt32LE(NIF_MESSAGE | NIF_ICON | NIF_TIP, 20);
	iconData.writeUInt32LE(WM_TRAY_ICON, 24);
	iconData.writeBigUInt64LE(BigInt(icon ?? 0), 32);
	iconData.write(`${TOOLTIP}\0`, 40, "utf16le");
	const addIcon = () => shell32.Shell_NotifyIconW(NIM_ADD, ptr(iconData)) !== 0;

	let window: Pointer | null = null;
	/** Microsoft's rules: foreground first, or the menu won't close on a click elsewhere; `WM_NULL` after. */
	const showMenu = () => {
		const cursor = new Int32Array(2);
		user32.GetCursorPos(ptr(cursor));
		user32.SetForegroundWindow(window);
		post({ type: "menu", open: true });
		user32.TrackPopupMenu(menu, TPM_RIGHTBUTTON, cursor[0] ?? 0, cursor[1] ?? 0, 0, window, null);
		user32.PostMessageW(window, WM.NULL, 0, 0);
		post({ type: "menu", open: false });
	};

	const windowProcedure = new JSCallback(
		(hwnd: Pointer, message: number, wParam: bigint | number, lParam: bigint | number) => {
			switch (trayAction(message, BigInt(wParam), BigInt(lParam), taskbarCreated)) {
				case "show-menu":
					showMenu();
					return 0;
				case "open":
					post({ type: "open" });
					return 0;
				case "exit":
					post({ type: "exit" });
					return 0;
				case "add-icon-again":
					// Explorer restarted, so the old icon is gone; a stray one would make NIM_ADD fail.
					shell32.Shell_NotifyIconW(NIM_DELETE, ptr(iconData));
					post({ type: "icon-added-again", iconAdded: addIcon() });
					return 0;
				case "allow-end-session":
					return 1;
				case "end-session":
					// Windows ends the process once this returns, so hold it while the main thread drains.
					post({ type: "end-session" });
					Atomics.wait(hold, 0, 0, END_SESSION_HOLD_MS);
					return 0;
				case "stop":
					// Closes the menu if it's open; its loop passes WM_QUIT on to the pump below.
					user32.EndMenu();
					user32.PostQuitMessage(0);
					return 0;
				case "ignore":
					return 0;
				case "default":
					return user32.DefWindowProcW(hwnd, message, wParam, lParam);
			}
		},
		{ args: ["ptr", "u32", "u64", "i64"], returns: "i64" },
	);

	// WNDCLASSEXW: 80 bytes.
	const windowClass = Buffer.alloc(80);
	windowClass.writeUInt32LE(windowClass.byteLength, 0);
	windowClass.writeBigUInt64LE(BigInt(windowProcedure.ptr ?? 0), 8);
	windowClass.writeBigUInt64LE(BigInt(instance ?? 0), 24);
	windowClass.writeBigUInt64LE(BigInt(ptr(className)), 64);
	const registered = user32.RegisterClassExW(ptr(windowClass)) !== 0;
	// Top-level and hidden, not HWND_MESSAGE: a message-only window misses the broadcasts.
	// bun-types widens a `ptr` return with `bigint`; Bun returns a number.
	window = registered
		? (user32.CreateWindowExW(
				0,
				ptr(className),
				ptr(wide(TOOLTIP)),
				0,
				0,
				0,
				0,
				0,
				null,
				null,
				instance,
				null,
			) as Pointer | null)
		: null;
	if (window === null) {
		windowProcedure.close();
		user32.DestroyMenu(menu);
		if (ownIcon) user32.DestroyIcon(ownIcon);
		if (registered) user32.UnregisterClassW(ptr(className), instance);
		post({
			type: "failed",
			message: "Windows wouldn't create the notification-area icon's window",
		});
		return;
	}
	iconData.writeBigUInt64LE(BigInt(window), 8);
	post({ type: "ready", hwnd: Number(window), iconAdded: addIcon() });

	// GetMessageW blocks this thread between messages, which is the point of the worker.
	const message = Buffer.alloc(48); // MSG
	while (user32.GetMessageW(ptr(message), null, 0, 0) > 0) {
		user32.TranslateMessage(ptr(message));
		user32.DispatchMessageW(ptr(message));
	}

	const iconRemoved = shell32.Shell_NotifyIconW(NIM_DELETE, ptr(iconData)) !== 0;
	user32.DestroyWindow(window);
	user32.UnregisterClassW(ptr(className), instance);
	user32.DestroyMenu(menu);
	if (ownIcon) user32.DestroyIcon(ownIcon);
	windowProcedure.close();
	post({ type: "stopped", iconRemoved });
}

self.onmessage = (event: MessageEvent<TrayStart>) => {
	try {
		run(event.data);
	} catch (error) {
		post({ type: "failed", message: error instanceof Error ? error.message : String(error) });
	}
	self.onmessage = null;
};

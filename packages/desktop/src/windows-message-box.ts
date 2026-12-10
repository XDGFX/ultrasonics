import { dlopen, ptr } from "bun:ffi";
import { printFatal, type ShowFatal } from "./fatal-message.ts";

const MB_ICONERROR = 0x10;

const wide = (text: string) => Buffer.from(`${text}\0`, "utf16le");

/**
 * `showFatal` on Windows: a message box with an error icon, which waits for the user. Falls back to
 * the terminal if Windows won't show one.
 */
export const windowsMessageBox: ShowFatal = (title, message) => {
	try {
		const { MessageBoxW } = dlopen("user32.dll", {
			MessageBoxW: { args: ["ptr", "ptr", "ptr", "u32"], returns: "i32" },
		}).symbols;
		if (MessageBoxW(null, ptr(wide(message)), ptr(wide(title)), MB_ICONERROR) !== 0) return;
	} catch {
		// Shown below instead.
	}
	printFatal(title, message);
};

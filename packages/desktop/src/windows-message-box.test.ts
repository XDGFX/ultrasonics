// The message box needs Windows, so this skips elsewhere; the `windows` CI job runs it. It reads the
// box Windows shows in another process, then closes it as a click on OK would.

import { dlopen, type Pointer, ptr } from "bun:ffi";
import { describe, expect, test } from "bun:test";
import { join } from "node:path";

const wide = (text: string) => Buffer.from(`${text}\0`, "utf16le");

/** The message box's window class, and the identifiers of its text and its icon. */
const DIALOG_CLASS = "#32770";
const TEXT_ID = 0xffff;
const ICON_ID = 0x14;
const STM_GETICON = 0x171;
const IDI_ERROR = 32513;
const WM_CLOSE = 0x10;

describe.skipIf(process.platform !== "win32")("the Windows fatal message box", () => {
	test("shows the title, the message and the error icon, and returns once closed", async () => {
		const user32 = dlopen("user32.dll", {
			FindWindowW: { args: ["ptr", "ptr"], returns: "ptr" },
			GetDlgItem: { args: ["ptr", "i32"], returns: "ptr" },
			GetWindowTextW: { args: ["ptr", "ptr", "i32"], returns: "i32" },
			SendMessageW: { args: ["ptr", "u32", "u64", "i64"], returns: "u64" },
			LoadIconW: { args: ["ptr", "u64"], returns: "ptr" },
			PostMessageW: { args: ["ptr", "u32", "u64", "i64"], returns: "i32" },
		}).symbols;
		const title = `ultrasonics test ${crypto.randomUUID()}`;
		const message = "Port 5200 is in use.\n\nThe log is at C:\\log.";
		const child = Bun.spawn(
			[
				process.execPath,
				join(import.meta.dir, "..", "test", "fixtures", "show-fatal.ts"),
				title,
				message,
			],
			{ stdout: "ignore", stderr: "pipe" },
		);
		try {
			let dialog: Pointer | null = null;
			const deadline = Date.now() + 10_000;
			while (dialog === null && Date.now() < deadline && child.exitCode === null) {
				await Bun.sleep(50);
				// bun-types widens a `ptr` return with `bigint`; Bun returns a number.
				dialog = user32.FindWindowW(ptr(wide(DIALOG_CLASS)), ptr(wide(title))) as Pointer | null;
			}
			expect(dialog).not.toBeNull();
			if (dialog === null) return;

			const text = Buffer.alloc(1024);
			const length = user32.GetWindowTextW(user32.GetDlgItem(dialog, TEXT_ID), ptr(text), 512);
			// The box shows the message with its line breaks as \r\n.
			expect(text.toString("utf16le", 0, length * 2).replaceAll("\r\n", "\n")).toBe(message);
			const icon = user32.GetDlgItem(dialog, ICON_ID);
			expect(icon).not.toBeNull();
			// System icons are shared, so the box's handle is the one LoadIconW gives here.
			expect(Number(user32.SendMessageW(icon, STM_GETICON, 0, 0))).toBe(
				Number(user32.LoadIconW(null, IDI_ERROR)),
			);

			user32.PostMessageW(dialog, WM_CLOSE, 0, 0);
			expect(await child.exited).toBe(0);
		} finally {
			child.kill();
		}
	}, 20_000);
});

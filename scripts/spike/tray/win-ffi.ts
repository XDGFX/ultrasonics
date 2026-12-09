// Spike: a notification-area icon from inside the Bun process, through bun:ffi and Win32.
// Proves: a JSCallback serves as the WndProc, Shell_NotifyIconW adds the icon, the message pump
// runs beside Bun.serve, TrackPopupMenu's modal loop returns, and WM_COMMAND reaches JS.
import { appendFileSync } from "node:fs";
import { dlopen, JSCallback, ptr } from "bun:ffi";

const LOG = process.env.TRAY_LOG;
const log = (msg: string) => {
	const line = `[win-ffi ${Date.now() % 100000}] ${msg}`;
	console.log(line);
	if (LOG) appendFileSync(LOG, `${line}\n`);
};
const wstr = (s: string) => Buffer.from(`${s}\0`, "utf16le");

const user32 = dlopen("user32.dll", {
	RegisterClassExW: { args: ["ptr"], returns: "u16" },
	CreateWindowExW: {
		args: ["u32", "ptr", "ptr", "u32", "i32", "i32", "i32", "i32", "ptr", "ptr", "ptr", "ptr"],
		returns: "ptr",
	},
	DefWindowProcW: { args: ["ptr", "u32", "u64", "i64"], returns: "i64" },
	PeekMessageW: { args: ["ptr", "ptr", "u32", "u32", "u32"], returns: "i32" },
	TranslateMessage: { args: ["ptr"], returns: "i32" },
	DispatchMessageW: { args: ["ptr"], returns: "i64" },
	PostMessageW: { args: ["ptr", "u32", "u64", "i64"], returns: "i32" },
	CreatePopupMenu: { args: [], returns: "ptr" },
	AppendMenuW: { args: ["ptr", "u32", "u64", "ptr"], returns: "i32" },
	TrackPopupMenu: { args: ["ptr", "u32", "i32", "i32", "i32", "ptr", "ptr"], returns: "i32" },
	SetForegroundWindow: { args: ["ptr"], returns: "i32" },
	GetCursorPos: { args: ["ptr"], returns: "i32" },
	SetTimer: { args: ["ptr", "u64", "u32", "ptr"], returns: "u64" },
	KillTimer: { args: ["ptr", "u64"], returns: "i32" },
	EndMenu: { args: [], returns: "i32" },
	RegisterWindowMessageW: { args: ["ptr"], returns: "u32" },
	LoadIconW: { args: ["ptr", "u64"], returns: "ptr" },
	DestroyWindow: { args: ["ptr"], returns: "i32" },
});
const shell32 = dlopen("shell32.dll", {
	Shell_NotifyIconW: { args: ["u32", "ptr"], returns: "i32" },
	ExtractIconExW: { args: ["ptr", "i32", "ptr", "ptr", "u32"], returns: "u32" },
});
const kernel32 = dlopen("kernel32.dll", {
	GetModuleHandleW: { args: ["ptr"], returns: "ptr" },
	GetLastError: { args: [], returns: "u32" },
});
const u = user32.symbols;

const WM_NULL = 0x0000;
const WM_COMMAND = 0x0111;
const WM_TIMER = 0x0113;
const WM_LBUTTONDBLCLK = 0x0203;
const WM_RBUTTONUP = 0x0205;
const WM_TRAY = 0x8001; // WM_APP + 1
const ID_OPEN = 1;
const ID_EXIT = 2;
const TIMER_END_MENU = 99;

const taskbarCreated = u.RegisterWindowMessageW(ptr(wstr("TaskbarCreated")));
let hwnd: number | null = null;
let menu: number | null = null;
let menuBlockedMs = -1;
let nestedCallbacks = 0;
let depth = 0;

function command(id: number) {
	if (id === ID_OPEN) log("ACTION open");
	if (id === ID_EXIT) {
		log("ACTION exit");
		void shutdown("menu");
	}
}

function showMenu() {
	const pt = new Int32Array(2);
	u.GetCursorPos(ptr(pt));
	u.SetForegroundWindow(hwnd); // TrackPopupMenu docs: else the menu won't close on an outside click
	const t = performance.now();
	u.TrackPopupMenu(menu, 0x0002 /* TPM_RIGHTBUTTON */, pt[0], pt[1], 0, hwnd, null);
	menuBlockedMs = performance.now() - t;
	u.PostMessageW(hwnd, WM_NULL, 0, 0);
	log(`menu closed after ${menuBlockedMs.toFixed(0)} ms`);
}

const wndProc = new JSCallback(
	(h: number, msg: number, wParam: number | bigint, lParam: number | bigint): number | bigint => {
		depth++;
		if (depth > 1) nestedCallbacks++;
		try {
			if (msg === WM_TRAY) {
				const event = Number(lParam) & 0xffff;
				if (event === WM_RBUTTONUP) showMenu();
				if (event === WM_LBUTTONDBLCLK) command(ID_OPEN);
				return 0;
			}
			if (msg === WM_COMMAND) {
				command(Number(wParam) & 0xffff);
				return 0;
			}
			if (msg === WM_TIMER && Number(wParam) === TIMER_END_MENU) {
				u.KillTimer(h, TIMER_END_MENU);
				log(`WM_TIMER inside the menu loop (nesting depth ${depth}); calling EndMenu`);
				u.EndMenu();
				return 0;
			}
			if (msg === taskbarCreated) {
				log("TaskbarCreated: re-adding icon");
				addIcon();
				return 0;
			}
			return u.DefWindowProcW(h, msg, wParam, lParam);
		} finally {
			depth--;
		}
	},
	{ args: ["ptr", "u32", "u64", "i64"], returns: "i64" },
);

const t0 = performance.now();
const hInstance = kernel32.symbols.GetModuleHandleW(null);
const className = wstr("UltrasonicsTrayWindow");
// WNDCLASSEXW, x64 layout: 80 bytes.
const wc = Buffer.alloc(80);
wc.writeUInt32LE(80, 0);
wc.writeBigUInt64LE(BigInt(wndProc.ptr as number), 8);
wc.writeBigUInt64LE(BigInt(hInstance ?? 0), 24);
wc.writeBigUInt64LE(BigInt(ptr(className)), 64);
const atom = u.RegisterClassExW(ptr(wc));
// A hidden top-level window, not HWND_MESSAGE, so it still receives the TaskbarCreated broadcast.
hwnd = u.CreateWindowExW(0, ptr(className), ptr(wstr("ultrasonics")), 0, 0, 0, 0, 0, null, null, hInstance, null);
log(`class atom ${atom}, hwnd ${hwnd ? "ok" : `null (error ${kernel32.symbols.GetLastError()})`}`);

menu = u.CreatePopupMenu();
u.AppendMenuW(menu, 0, ID_OPEN, ptr(wstr("Open ultrasonics")));
u.AppendMenuW(menu, 0, ID_EXIT, ptr(wstr("Exit ultrasonics")));

// The exe's own icon (from --windows-icon) when compiled; the stock application icon otherwise.
const small = new BigUint64Array(1);
const got = shell32.symbols.ExtractIconExW(ptr(wstr(process.execPath)), 0, null, ptr(small), 1);
const hIcon = got > 0 && small[0] ? Number(small[0]) : u.LoadIconW(null, 32512);
log(`icon from ${got > 0 && small[0] ? "the executable" : "IDI_APPLICATION"}`);

// NOTIFYICONDATAW, x64 layout: 976 bytes.
const nid = Buffer.alloc(976);
nid.writeUInt32LE(976, 0);
nid.writeBigUInt64LE(BigInt(hwnd ?? 0), 8);
nid.writeUInt32LE(1, 16); // uID
nid.writeUInt32LE(0x1 | 0x2 | 0x4, 20); // NIF_MESSAGE | NIF_ICON | NIF_TIP
nid.writeUInt32LE(WM_TRAY, 24);
nid.writeBigUInt64LE(BigInt(hIcon ?? 0), 32);
nid.write("ultrasonics\0", 40, "utf16le");
function addIcon() {
	const ok = shell32.symbols.Shell_NotifyIconW(0 /* NIM_ADD */, ptr(nid));
	log(`Shell_NotifyIconW(NIM_ADD) = ${ok}${ok ? "" : ` (error ${kernel32.symbols.GetLastError()})`}`);
	return ok;
}
addIcon();
log(`tray ready in ${(performance.now() - t0).toFixed(1)} ms`);

// Pump this thread's messages from Bun's event loop; GetMessageW would block JS for good.
const msgBuf = Buffer.alloc(48); // MSG, x64
let pumped = 0;
const pump = setInterval(() => {
	while (u.PeekMessageW(ptr(msgBuf), null, 0, 0, 1 /* PM_REMOVE */)) {
		pumped++;
		u.TranslateMessage(ptr(msgBuf));
		u.DispatchMessageW(ptr(msgBuf));
	}
}, 50);

const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("ok") });
log(`server on ${server.port}`);

let stopping = false;
async function shutdown(reason: string) {
	if (stopping) return;
	stopping = true;
	log(`SHUTDOWN begin (${reason})`);
	await Bun.sleep(200); // stands in for draining runs
	const ok = shell32.symbols.Shell_NotifyIconW(2 /* NIM_DELETE */, ptr(nid));
	clearInterval(pump);
	u.DestroyWindow(hwnd);
	server.stop();
	log(`SHUTDOWN done (NIM_DELETE=${ok}, messages pumped ${pumped}, nested callbacks ${nestedCallbacks})`);
	process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));

// Self-test: simulate what a user's clicks would send, since a runner cannot click.
if (process.argv.includes("--self-test")) {
	setTimeout(async () => {
		log(`fetch while pumping: ${(await fetch(`http://127.0.0.1:${server.port}/`)).status}`);
		// A right-click on the icon: opens the real menu; a timer closes it from inside its loop.
		u.SetTimer(hwnd, TIMER_END_MENU, 1500, null);
		const late = performance.now();
		setTimeout(() => log(`a 100 ms JS timer set before the menu fired after ${(performance.now() - late).toFixed(0)} ms`), 100);
		u.PostMessageW(hwnd, WM_TRAY, 1, WM_RBUTTONUP);
		await Bun.sleep(2500);
		u.PostMessageW(hwnd, WM_COMMAND, ID_OPEN, 0);
		await Bun.sleep(300);
		u.PostMessageW(hwnd, WM_COMMAND, ID_EXIT, 0);
	}, 1000);
	setTimeout(() => {
		log("SELF-TEST TIMED OUT");
		process.exit(2);
	}, 20000);
}

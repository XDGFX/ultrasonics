// Spike: a menu bar icon from inside the Bun process, through bun:ffi and the Objective-C runtime.
// Proves: AppKit loads, a status item and menu are created, a JSCallback serves as the menu
// items' action, the event pump runs beside Bun.serve, and a quit Apple event reaches JS.
import { CFunction, dlopen, JSCallback, ptr } from "bun:ffi";

const log = (msg: string) => console.log(`[mac-ffi ${Date.now() % 100000}] ${msg}`);
const cstr = (s: string) => ptr(Buffer.from(`${s}\0`, "utf8"));

const objc = dlopen("/usr/lib/libobjc.A.dylib", {
	objc_getClass: { args: ["ptr"], returns: "ptr" },
	sel_registerName: { args: ["ptr"], returns: "ptr" },
	objc_allocateClassPair: { args: ["ptr", "ptr", "u64"], returns: "ptr" },
	objc_registerClassPair: { args: ["ptr"], returns: "void" },
	class_addMethod: { args: ["ptr", "ptr", "ptr", "ptr"], returns: "bool" },
	objc_msgSend: { args: [], returns: "void" },
});
// Loading AppKit registers its classes with the runtime.
dlopen("/System/Library/Frameworks/AppKit.framework/AppKit", {
	NSApplicationLoad: { args: [], returns: "bool" },
});

const msgSendPtr = objc.symbols.objc_msgSend.ptr;
if (!msgSendPtr) throw new Error("no objc_msgSend");
// arm64 objc_msgSend must be called through a prototype that matches the method exactly.
const send = {
	p: CFunction({ ptr: msgSendPtr, args: ["ptr", "ptr"], returns: "ptr" }),
	pp: CFunction({ ptr: msgSendPtr, args: ["ptr", "ptr", "ptr"], returns: "ptr" }),
	ppv: CFunction({ ptr: msgSendPtr, args: ["ptr", "ptr", "ptr"], returns: "void" }),
	pv: CFunction({ ptr: msgSendPtr, args: ["ptr", "ptr"], returns: "void" }),
	pd: CFunction({ ptr: msgSendPtr, args: ["ptr", "ptr", "f64"], returns: "ptr" }),
	pi: CFunction({ ptr: msgSendPtr, args: ["ptr", "ptr", "i64"], returns: "bool" }),
	pib: CFunction({ ptr: msgSendPtr, args: ["ptr", "ptr", "i64"], returns: "void" }),
	ppp: CFunction({ ptr: msgSendPtr, args: ["ptr", "ptr", "ptr", "ptr", "ptr"], returns: "ptr" }),
	next: CFunction({
		ptr: msgSendPtr,
		args: ["ptr", "ptr", "u64", "ptr", "ptr", "bool"],
		returns: "ptr",
	}),
	ib: CFunction({ ptr: msgSendPtr, args: ["ptr", "ptr", "i64"], returns: "void" }),
};

const cls = (n: string) => objc.symbols.objc_getClass(cstr(n));
const sel = (n: string) => objc.symbols.sel_registerName(cstr(n));
const nsstr = (s: string) => send.pp(cls("NSString"), sel("stringWithUTF8String:"), cstr(s));

// A target class whose methods are JSCallbacks.
const onOpen = new JSCallback(() => log("ACTION open"), {
	args: ["ptr", "ptr", "ptr"],
	returns: "void",
});
let quitRequests = 0;
const onExit = new JSCallback(
	() => {
		log("ACTION exit");
		void shutdown("menu");
	},
	{ args: ["ptr", "ptr", "ptr"], returns: "void" },
);
// applicationShouldTerminate: (Dock Quit, Cmd-Q, a quit Apple event). Cancel, then stop ourselves.
const onShouldTerminate = new JSCallback(
	() => {
		quitRequests++;
		log("ACTION applicationShouldTerminate");
		void shutdown("quit apple event");
		return 0; // NSTerminateCancel
	},
	{ args: ["ptr", "ptr", "ptr"], returns: "u64" },
);

const targetClass = objc.symbols.objc_allocateClassPair(cls("NSObject"), cstr("UltrasonicsTrayTarget"), 0);
objc.symbols.class_addMethod(targetClass, sel("openUltrasonics:"), onOpen.ptr, cstr("v@:@"));
objc.symbols.class_addMethod(targetClass, sel("exitUltrasonics:"), onExit.ptr, cstr("v@:@"));
objc.symbols.class_addMethod(
	targetClass,
	sel("applicationShouldTerminate:"),
	onShouldTerminate.ptr,
	cstr("Q@:@"),
);
objc.symbols.objc_registerClassPair(targetClass);
const target = send.p(send.p(targetClass, sel("alloc")), sel("init"));

const t0 = performance.now();
const app = send.p(cls("NSApplication"), sel("sharedApplication"));
send.pi(app, sel("setActivationPolicy:"), 1); // NSApplicationActivationPolicyAccessory: no Dock icon
send.ppv(app, sel("setDelegate:"), target);
send.pv(app, sel("finishLaunching"));

const statusBar = send.p(cls("NSStatusBar"), sel("systemStatusBar"));
const item = send.pd(statusBar, sel("statusItemWithLength:"), -1); // NSVariableStatusItemLength
const button = send.p(item, sel("button"));
send.ppv(button, sel("setTitle:"), nsstr("♫"));

const menu = send.p(send.p(cls("NSMenu"), sel("alloc")), sel("init"));
for (const [title, action] of [
	["Open ultrasonics", "openUltrasonics:"],
	["Exit ultrasonics", "exitUltrasonics:"],
] as const) {
	const mi = send.ppp(
		send.p(cls("NSMenuItem"), sel("alloc")),
		sel("initWithTitle:action:keyEquivalent:"),
		nsstr(title),
		sel(action),
		nsstr(""),
	);
	send.ppv(mi, sel("setTarget:"), target);
	send.ppv(menu, sel("addItem:"), mi);
}
send.ppv(item, sel("setMenu:"), menu);
log(`status item ready in ${(performance.now() - t0).toFixed(1)} ms (item=${item ? "ok" : "null"})`);

// Pump AppKit events from Bun's event loop instead of [NSApp run], which would never return.
const distantPast = send.p(cls("NSDate"), sel("distantPast"));
const mode = nsstr("kCFRunLoopDefaultMode");
let pumped = 0;
const pump = setInterval(() => {
	for (;;) {
		const ev = send.next(app, sel("nextEventMatchingMask:untilDate:inMode:dequeue:"), 0xffffffffffffffffn, distantPast, mode, true);
		if (!ev) break;
		pumped++;
		send.ppv(app, sel("sendEvent:"), ev);
	}
}, 50);

// The server keeps answering while the pump runs.
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("ok") });
log(`server on ${server.port}`);

let stopping = false;
async function shutdown(reason: string) {
	if (stopping) return;
	stopping = true;
	log(`SHUTDOWN begin (${reason})`);
	await Bun.sleep(200); // stands in for draining runs
	send.ppv(statusBar, sel("removeStatusItem:"), item);
	clearInterval(pump);
	server.stop();
	log(`SHUTDOWN done (events pumped: ${pumped}, quit requests: ${quitRequests})`);
	process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

// Self-test: simulate the menu clicks the runner cannot make.
if (process.argv.includes("--self-test")) {
	setTimeout(async () => {
		const res = await fetch(`http://127.0.0.1:${server.port}/`);
		log(`fetch while pumping: ${res.status}`);
		send.pib(menu, sel("performActionForItemAtIndex:"), 0);
		await Bun.sleep(300);
		send.pib(menu, sel("performActionForItemAtIndex:"), 1);
	}, 1000);
}

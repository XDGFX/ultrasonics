import type { JSCallback } from "bun:ffi";
import { readFileSync } from "node:fs";
import menuBarIcon2x from "../assets/menu-bar-icon@2x.png" with { type: "file" };
import menuBarIcon from "../assets/menu-bar-icon.png" with { type: "file" };
import {
	cls,
	create,
	defineObject,
	getInteger,
	getObject,
	getObjectWith,
	type Id,
	messageShape,
	nsData,
	nsString,
	sel,
	sendBool,
	sendInteger,
	sendObject,
	sendVoid,
	withAutoreleasePool,
} from "./objc.ts";
import type { Tray, TrayHandlers } from "./tray.ts";

export const OPEN_TITLE = "Open ultrasonics";
export const QUIT_TITLE = "Quit ultrasonics";
/** What `gracefulStop` logs for the menu bar's Quit and ⌘Q, which AppKit can't tell apart. */
export const QUIT_REASON = "Quit ultrasonics";
/** What `gracefulStop` logs for a quit Apple event: `osascript`'s `quit`, and logout. */
export const QUIT_EVENT_REASON = "a quit Apple event";

/** `NSTerminateCancel`: `terminate:` returns, and the app stops itself once drained. */
export const TERMINATE_CANCEL = 0;
/** How often AppKit's events are taken from Bun's event loop (research §3.1). */
export const PUMP_MS = 50;
/** The menu bar icon's side in points; the 1x image has as many pixels. */
export const MENU_BAR_ICON_POINTS = 16;

/** What the delegate needs from AppKit, apart from the FFI that calls it. */
export interface AppKitQuit {
	/** Holds the quit Apple event being handled, so its sender waits until the app has stopped. */
	holdQuitEvent(): void;
	/** Sends the application `terminate:`, which asks the delegate's `applicationShouldTerminate:`. */
	terminate(): void;
}

/** The app delegate's and the menu's methods, as the menu bar's FFI half calls them. */
export interface MenuBarDelegate {
	/** **Open ultrasonics**. */
	openItem(): void;
	/** `applicationShouldHandleReopen:hasVisibleWindows:`: the app double-clicked while it runs. */
	reopen(): boolean;
	/** The `quit` Apple event's handler, in place of AppKit's own. */
	quitEvent(): void;
	/** `applicationShouldTerminate:`: Quit, ⌘Q and every quit event arrive here. */
	shouldTerminate(): number;
}

/**
 * Every quit reaches `applicationShouldTerminate:`, which starts the stop and answers
 * `NSTerminateCancel`, not `NSTerminateLater`: `NSTerminateLater` holds `terminate:` in a nested
 * run loop on the main thread, where Bun's event loop can't run, so the stop it waits for never
 * finishes. A quit Apple event is held instead, and answered as the app exits.
 */
export function menuBarDelegate(handlers: TrayHandlers, appKit: AppKitQuit): MenuBarDelegate {
	let reason = QUIT_REASON;
	return {
		openItem: () => handlers.onOpen(),
		reopen: () => {
			handlers.onOpen();
			// Nothing for AppKit to do: there's no window to show.
			return false;
		},
		quitEvent: () => {
			appKit.holdQuitEvent();
			reason = QUIT_EVENT_REASON;
			try {
				appKit.terminate();
			} finally {
				reason = QUIT_REASON;
			}
		},
		shouldTerminate: () => {
			handlers.onExit(reason);
			return TERMINATE_CANCEL;
		},
	};
}

// The FFI half, on macOS only. AppKit must stay on the main thread, so the menu bar can't move
// into a Worker as Windows' tray does; an open menu pauses the JS thread (ADR-0045 §7).

/** `NSApplicationActivationPolicyAccessory`: no Dock icon, as `LSUIElement` says. */
export const ACCESSORY_POLICY = 1;
const VARIABLE_LENGTH = -1;
const CRITICAL_ALERT = 2;
const ANY_EVENT = 0xffff_ffff_ffff_ffffn;
/** The four-character codes of the `quit` Apple event: `'aevt'`, `'quit'`. */
const CORE_EVENT_CLASS = 0x6165_7674;
const QUIT_EVENT_ID = 0x7175_6974;

const getStatusItem = messageShape<[number], Id>(["f64"], "ptr");
const initWithSize = messageShape<[number, number], Id>(["f64", "f64"], "ptr");
const setSize = messageShape<[number, number], void>(["f64", "f64"], "void");
const initMenuItem = messageShape<[Id, Id, Id], Id>(["ptr", "ptr", "ptr"], "ptr");
const setEventHandler = messageShape<[Id, Id, number, number], void>(
	["ptr", "ptr", "u32", "u32"],
	"void",
);
const nextEvent = messageShape<[bigint, Id, Id, boolean], Id>(["u64", "ptr", "ptr", "bool"], "ptr");

/** While no menu bar is up, as under the fatal alert: a quit ends the alert, which then exits 1. */
function alertDelegate(app: Id): MenuBarDelegate {
	const endAlert = () => sendVoid(app, "abortModal");
	return {
		openItem: () => {},
		reopen: () => false,
		quitEvent: endAlert,
		shouldTerminate: () => {
			endAlert();
			return TERMINATE_CANCEL;
		},
	};
}

interface Application {
	app: Id;
	/** The one app delegate, which also handles the quit event and **Open ultrasonics**. */
	delegate: Id;
	eventManager: Id;
	/** Held so the callbacks behind the delegate's methods are never collected. */
	callbacks: JSCallback[];
	/** What the delegate's methods do now. */
	current: MenuBarDelegate;
}
let shared: Application | undefined;

function menuItem(title: string, action: string, key: string, target: Id): Id {
	const item = initMenuItem(
		getObject(cls("NSMenuItem"), "alloc"),
		"initWithTitle:action:keyEquivalent:",
		nsString(title),
		sel(action),
		nsString(key),
	);
	sendObject(item, "setTarget:", target);
	return item;
}

/** The app menu with **Quit ultrasonics** (⌘Q), which applies while ultrasonics is active. */
function mainMenu(app: Id): Id {
	const menu = create("NSMenu");
	const appMenu = create("NSMenu");
	sendObject(appMenu, "addItem:", menuItem(QUIT_TITLE, "terminate:", "q", app));
	const holder = create("NSMenuItem");
	sendObject(holder, "setSubmenu:", appMenu);
	sendObject(menu, "addItem:", holder);
	return menu;
}

/**
 * `NSApplication`, set up once: no Dock icon (the accessory policy, as `LSUIElement` says), the
 * delegate, the main menu, and the quit event's handler in place of AppKit's.
 */
function application(): Application {
	if (shared) return shared;
	const app = getObject(cls("NSApplication"), "sharedApplication");
	// Only called once `shared` is set, from AppKit.
	const route = (method: keyof MenuBarDelegate) => () => application().current[method]();
	const { instance: delegate, callbacks } = defineObject("UltrasonicsAppDelegate", [
		{
			selector: "openUltrasonics:",
			types: "v@:@",
			args: ["ptr"],
			returns: "void",
			body: route("openItem"),
		},
		{
			selector: "applicationShouldTerminate:",
			types: "Q@:@",
			args: ["ptr"],
			returns: "u64",
			body: route("shouldTerminate"),
		},
		{
			selector: "applicationShouldHandleReopen:hasVisibleWindows:",
			types: "c@:@c",
			args: ["ptr", "bool"],
			returns: "bool",
			body: route("reopen"),
		},
		{
			selector: "handleQuitEvent:withReplyEvent:",
			types: "v@:@@",
			args: ["ptr", "ptr"],
			returns: "void",
			body: route("quitEvent"),
		},
	]);
	sendInteger(app, "setActivationPolicy:", ACCESSORY_POLICY);
	sendObject(app, "setDelegate:", delegate);
	sendObject(app, "setMainMenu:", mainMenu(app));
	sendVoid(app, "finishLaunching");
	// After `finishLaunching`, which installs AppKit's own handler.
	const eventManager = getObject(cls("NSAppleEventManager"), "sharedAppleEventManager");
	setEventHandler(
		eventManager,
		"setEventHandler:andSelector:forEventClass:andEventID:",
		delegate,
		sel("handleQuitEvent:withReplyEvent:"),
		CORE_EVENT_CLASS,
		QUIT_EVENT_ID,
	);
	shared = { app, delegate, eventManager, callbacks, current: alertDelegate(app) };
	return shared;
}

/** The menu bar's template image: black and clear, so macOS colours it for the menu bar. */
function templateImage(): Id {
	const side = MENU_BAR_ICON_POINTS;
	const image = initWithSize(getObject(cls("NSImage"), "alloc"), "initWithSize:", side, side);
	for (const path of [menuBarIcon, menuBarIcon2x]) {
		const data = nsData(readFileSync(path));
		const representation = getObjectWith(cls("NSBitmapImageRep"), "imageRepWithData:", data);
		setSize(representation, "setSize:", side, side);
		sendObject(image, "addRepresentation:", representation);
	}
	sendBool(image, "setTemplate:", true);
	return image;
}

/** A menu bar icon that is showing, with what the FFI tests look at. */
export interface MacMenuBar {
	statusItem: Id;
	menu: Id;
	application: Id;
	delegate: Id;
	/** Takes the icon down and answers any held quit event, as the app exits. */
	remove(): void;
}

/** The macOS menu bar icon, as the `Tray` the app starts once listening. */
export function macMenuBar(): Tray {
	let shown: MacMenuBar | undefined;
	return {
		start: (handlers) => {
			shown = startMacMenuBar(handlers);
		},
		stop: async () => shown?.remove(),
	};
}

/**
 * The menu bar icon with **Open ultrasonics**, a separator and **Quit ultrasonics**, and AppKit's
 * events pumped every `PUMP_MS` from Bun's event loop, since `[NSApp run]` would never return.
 */
export function startMacMenuBar(handlers: TrayHandlers): MacMenuBar {
	const shell = application();
	const { app, delegate, eventManager } = shell;
	const held: Id[] = [];
	shell.current = menuBarDelegate(handlers, {
		holdQuitEvent: () => held.push(getObject(eventManager, "suspendCurrentAppleEvent")),
		terminate: () => sendObject(app, "terminate:", null),
	});

	const statusBar = getObject(cls("NSStatusBar"), "systemStatusBar");
	// The status bar doesn't keep the item: retained here, it stays until it is removed.
	const statusItem = getObject(
		getStatusItem(statusBar, "statusItemWithLength:", VARIABLE_LENGTH),
		"retain",
	);
	const button = getObject(statusItem, "button");
	sendObject(button, "setImage:", templateImage());
	sendObject(button, "setToolTip:", nsString("ultrasonics"));
	const menu = create("NSMenu");
	sendObject(menu, "addItem:", menuItem(OPEN_TITLE, "openUltrasonics:", "", delegate));
	sendObject(menu, "addItem:", getObject(cls("NSMenuItem"), "separatorItem"));
	sendObject(menu, "addItem:", menuItem(QUIT_TITLE, "terminate:", "", app));
	sendObject(statusItem, "setMenu:", menu);

	const distantPast = getObject(cls("NSDate"), "distantPast");
	const mode = getObject(nsString("kCFRunLoopDefaultMode"), "retain");
	const pump = setInterval(
		() =>
			withAutoreleasePool(() => {
				for (;;) {
					const event = nextEvent(
						app,
						"nextEventMatchingMask:untilDate:inMode:dequeue:",
						ANY_EVENT,
						distantPast,
						mode,
						true,
					);
					if (!event) return;
					sendObject(app, "sendEvent:", event);
				}
			}),
		PUMP_MS,
	);

	let removed = false;
	return {
		statusItem,
		menu,
		application: app,
		delegate,
		remove: () => {
			if (removed) return;
			removed = true;
			clearInterval(pump);
			sendObject(statusBar, "removeStatusItem:", statusItem);
			shell.current = alertDelegate(app);
			// The app is about to exit, so whoever asked it to quit hears that it did.
			for (const event of held.splice(0))
				sendObject(eventManager, "resumeWithSuspensionID:", event);
		},
	};
}

/** `showFatal` on macOS: a modal alert, brought to the front, since there's no console. */
export function showMacAlert(title: string, message: string): void {
	const { app } = application();
	const alert = create("NSAlert");
	sendObject(alert, "setMessageText:", nsString(title));
	sendObject(alert, "setInformativeText:", nsString(message));
	sendInteger(alert, "setAlertStyle:", CRITICAL_ALERT);
	sendBool(app, "activateIgnoringOtherApps:", true);
	getInteger(alert, "runModal");
}

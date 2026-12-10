import { CString, type Pointer } from "bun:ffi";
import { afterEach, describe, expect, test } from "bun:test";
import {
	ACCESSORY_POLICY,
	type MacMenuBar,
	menuBarDelegate,
	OPEN_TITLE,
	QUIT_EVENT_REASON,
	QUIT_REASON,
	QUIT_TITLE,
	showMacAlert,
	startMacMenuBar,
	TERMINATE_CANCEL,
} from "./mac-menu-bar.ts";
import {
	cls,
	getInteger,
	getObject,
	getObjectWith,
	type Id,
	messageShape,
	nsString,
	sel,
	sendInteger,
	sendObject,
} from "./objc.ts";

/** Actions that record what the menu bar asked for. */
function recordingActions() {
	const calls: string[] = [];
	return {
		calls,
		actions: {
			open: () => {
				calls.push("open");
			},
			stop: async (reason: string) => {
				calls.push(`stop: ${reason}`);
			},
		},
	};
}

describe("the menu bar's delegate", () => {
	test("Open ultrasonics opens the browser", () => {
		const { calls, actions } = recordingActions();
		const delegate = menuBarDelegate(actions, { holdQuitEvent: () => {}, terminate: () => {} });

		delegate.openItem();

		expect(calls).toEqual(["open"]);
	});

	test("a reopen (the app double-clicked again) opens the browser and asks AppKit for nothing", () => {
		const { calls, actions } = recordingActions();
		const delegate = menuBarDelegate(actions, { holdQuitEvent: () => {}, terminate: () => {} });

		expect(delegate.reopen()).toBe(false);
		expect(calls).toEqual(["open"]);
	});

	test("applicationShouldTerminate: starts the stop and cancels AppKit's own termination", () => {
		const { calls, actions } = recordingActions();
		const delegate = menuBarDelegate(actions, { holdQuitEvent: () => {}, terminate: () => {} });

		expect(delegate.shouldTerminate()).toBe(TERMINATE_CANCEL);
		expect(calls).toEqual([`stop: ${QUIT_REASON}`]);
	});

	test("a quit Apple event is held, then goes through applicationShouldTerminate: under its own reason", () => {
		const { calls, actions } = recordingActions();
		let delegate: ReturnType<typeof menuBarDelegate> | undefined;
		delegate = menuBarDelegate(actions, {
			holdQuitEvent: () => calls.push("hold"),
			// AppKit's terminate: asks the delegate, as the real one does.
			terminate: () => calls.push(`answered ${delegate?.shouldTerminate()}`),
		});

		delegate.quitEvent();
		delegate.shouldTerminate();

		expect(calls).toEqual([
			"hold",
			`stop: ${QUIT_EVENT_REASON}`,
			`answered ${TERMINATE_CANCEL}`,
			`stop: ${QUIT_REASON}`,
		]);
	});
});

// AppKit and the Objective-C runtime exist only on macOS; the delegate above runs everywhere.
describe.skipIf(process.platform !== "darwin")("the menu bar through AppKit", () => {
	const utf8String = messageShape<[], Pointer | null>([], "ptr");
	const itemAtIndex = messageShape<[number], Id>(["i64"], "ptr");
	const getBool = messageShape<[], boolean>([], "bool");
	const reopen = messageShape<[Id, boolean], boolean>(["ptr", "bool"], "bool");
	const performLater = messageShape<[Id, Id, number, Id], void>(
		["ptr", "ptr", "f64", "ptr"],
		"void",
	);
	const text = (string: Id) => {
		const bytes = utf8String(string, "UTF8String");
		return bytes ? String(new CString(bytes)) : "";
	};
	/** Sends `selector` to `receiver` after `seconds`, from inside the run loop mode `mode`. */
	const later = (receiver: Id, selector: string, seconds: number, mode: string) =>
		performLater(
			receiver,
			"performSelector:withObject:afterDelay:inModes:",
			sel(selector),
			null,
			seconds,
			getObjectWith(cls("NSArray"), "arrayWithObject:", nsString(mode)),
		);

	let menuBar: MacMenuBar | undefined;
	afterEach(() => {
		menuBar?.remove();
		menuBar = undefined;
	});

	test("the status item is up with a template image and the menu Open, a separator, Quit", () => {
		menuBar = startMacMenuBar(recordingActions().actions);

		const image = getObject(getObject(menuBar.statusItem, "button"), "image");
		expect(image).not.toBeNull();
		expect(getBool(image, "isTemplate")).toBe(true);
		const items = [0, 1, 2].map((index) =>
			itemAtIndex(menuBar?.menu ?? null, "itemAtIndex:", index),
		);
		expect(getInteger(menuBar.menu, "numberOfItems")).toBe(3n);
		expect(items.map((item) => text(getObject(item, "title")))).toEqual([
			OPEN_TITLE,
			"",
			QUIT_TITLE,
		]);
		expect(getBool(items[1] ?? null, "isSeparatorItem")).toBe(true);
	});

	test("no Dock icon: the application runs with the accessory activation policy", () => {
		menuBar = startMacMenuBar(recordingActions().actions);

		expect(getInteger(menuBar.application, "activationPolicy")).toBe(BigInt(ACCESSORY_POLICY));
	});

	test("both items reach JS; Quit goes through terminate: and returns", () => {
		const { calls, actions } = recordingActions();
		menuBar = startMacMenuBar(actions);

		sendInteger(menuBar.menu, "performActionForItemAtIndex:", 0);
		sendInteger(menuBar.menu, "performActionForItemAtIndex:", 2);

		expect(calls).toEqual(["open", `stop: ${QUIT_REASON}`]);
	});

	test("the main menu's app menu has Quit ultrasonics on ⌘Q, sending terminate:", () => {
		const { calls, actions } = recordingActions();
		menuBar = startMacMenuBar(actions);

		const appMenu = getObject(
			itemAtIndex(getObject(menuBar.application, "mainMenu"), "itemAtIndex:", 0),
			"submenu",
		);
		const quit = itemAtIndex(appMenu, "itemAtIndex:", 0);
		expect(text(getObject(quit, "title"))).toBe(QUIT_TITLE);
		expect(text(getObject(quit, "keyEquivalent"))).toBe("q");
		sendInteger(appMenu, "performActionForItemAtIndex:", 0);
		expect(calls).toEqual([`stop: ${QUIT_REASON}`]);
	});

	test("the application's reopen reaches JS and opens the browser", () => {
		const { calls, actions } = recordingActions();
		menuBar = startMacMenuBar(actions);

		const answer = reopen(
			menuBar.delegate,
			"applicationShouldHandleReopen:hasVisibleWindows:",
			menuBar.application,
			false,
		);

		expect(answer).toBe(false);
		expect(calls).toEqual(["open"]);
	});

	test("once removed, the menu bar answers no more, and removing it again does nothing", () => {
		const { calls, actions } = recordingActions();
		menuBar = startMacMenuBar(actions);

		menuBar.remove();
		menuBar.remove();
		sendInteger(menuBar.menu, "performActionForItemAtIndex:", 0);

		expect(calls).toEqual([]);
	});

	test("while the menu is open the JS thread waits, and a request made meanwhile is answered once it closes", async () => {
		// ADR-0045 §7 accepts the stall: requests wait rather than fail. Measured, not bounded.
		const holdSeconds = 1;
		menuBar = startMacMenuBar(recordingActions().actions);
		const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("ok") });
		try {
			// Outside this process, so it isn't held with the JS thread; it asks once the menu is open.
			const request = Bun.spawn(
				["sh", "-c", `sleep 0.3; curl -s -o /dev/null -w '%{http_code}' ${server.url}`],
				{ stdout: "pipe" },
			);
			later(menuBar.menu, "cancelTracking", holdSeconds, "NSEventTrackingRunLoopMode");
			const opened = performance.now();
			let timerAt = 0;
			setTimeout(() => {
				timerAt = performance.now() - opened;
			}, 100);

			// Opens the menu and tracks it, on this thread, until `cancelTracking` closes it.
			sendObject(getObject(menuBar.statusItem, "button"), "performClick:", null);
			const closedAt = performance.now() - opened;
			const status = await new Response(request.stdout).text();

			console.info(
				`The menu was open ${closedAt.toFixed(0)} ms; a 100 ms timer fired at ${timerAt.toFixed(0)} ms`,
			);
			expect(closedAt).toBeGreaterThanOrEqual(holdSeconds * 1000);
			expect(timerAt).toBeGreaterThanOrEqual(closedAt);
			expect(status).toBe("200");
		} finally {
			await server.stop();
		}
	});

	test("showFatal's alert is modal: it returns only once the alert ends", () => {
		const application = getObject(cls("NSApplication"), "sharedApplication");
		let ended = false;
		later(application, "abortModal", 0.2, "NSModalPanelRunLoopMode");
		setTimeout(() => {
			ended = true;
		}, 0);

		showMacAlert("ultrasonics can't start", "A test alert, ended by the test.");

		// The JS timer couldn't fire while the alert held the thread.
		expect(ended).toBe(false);
	});
});

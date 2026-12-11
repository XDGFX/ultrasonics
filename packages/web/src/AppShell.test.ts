import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mountApp, settle } from "../test/mount-app.ts";
import type { Applet, UpdateNotice } from "./api-client.ts";
import { DOCKER_PULL, page } from "./app-update.ts";
import { formatWhen } from "./clock.ts";
import { MARK } from "./logo-assets.ts";

const applet: Applet = {
	id: "a1",
	name: "weekly",
	enabled: true,
	definition: {
		inputs: [{ plugin: "spotify", settings: { source: "all" } }],
		modifiers: [],
		outputs: [{ plugin: "plex", settings: {} }],
	},
	schedule: null,
	hasWebhook: false,
};

afterEach(() => {
	document.body.innerHTML = "";
});

describe("the shell", () => {
	test("shows the chroma-pixel mark and links to applets and settings from the rail", async () => {
		const { wrapper } = await mountApp("/", { applets: [applet] });
		const rail = wrapper.get("nav.rail");
		expect(rail.get('[aria-label="ultrasonics"] img').attributes("src")).toBe(`/${MARK}`);
		expect(rail.findAll("a").map((link) => link.attributes("href"))).toEqual(
			expect.arrayContaining(["/", "/settings"]),
		);
	});

	test("marks the rail entry the current screen belongs under", async () => {
		const { wrapper } = await mountApp("/services/plex", { applets: [applet] });
		const active = wrapper.findAll('nav.rail a[data-active="true"]');
		expect(active.map((link) => link.attributes("href"))).toEqual(["/settings"]);
	});

	test("shows where the user is in the breadcrumb bar", async () => {
		const { wrapper } = await mountApp("/applets/a1", { applets: [applet] });
		const crumbs = wrapper.get('nav[aria-label="breadcrumb"]');
		expect(crumbs.findAll("li").map((crumb) => crumb.text())).toEqual(["applets", "weekly"]);
		expect(crumbs.get("a").attributes("href")).toBe("/");
	});

	test("shows the exposure banner, with where and when, until it is dismissed", async () => {
		const exposure = { at: Date.now() - 60_000, address: "203.0.113.9" };
		const { wrapper } = await mountApp("/", { applets: [applet], exposure });
		const banner = wrapper.get('[data-banner="exposed"]');
		expect(banner.get('[data-exposure="address"]').text()).toBe(exposure.address);
		expect(banner.get('[data-exposure="at"]').text()).toBe(formatWhen(exposure.at));

		await banner.get('[data-action="dismiss-exposure"]').trigger("click");
		await settle();
		expect(wrapper.find('[data-banner="exposed"]').exists()).toBe(false);
	});

	test("shows no exposure banner when nothing public was seen", async () => {
		const { wrapper } = await mountApp("/", { applets: [applet] });
		expect(wrapper.find('[data-banner="exposed"]').exists()).toBe(false);
	});
});

describe("the update notice", () => {
	const update: UpdateNotice = {
		version: "2.0.1",
		url: "https://github.com/XDGFX/ultrasonics/releases/tag/v2.0.1",
		publishedAt: Date.UTC(2026, 10, 1, 10),
	};
	const behind = { applets: [applet], version: "2.0.0", updateCheck: true, update };
	const NOTICE = '[data-notice="update"]';

	test("names the release and the running version, and links to the release notes", async () => {
		const { wrapper } = await mountApp("/", behind);
		const notice = wrapper.get(NOTICE);
		expect(notice.get('[data-update="version"]').text()).toBe("2.0.1");
		expect(notice.get('[data-update="running"]').text()).toBe("2.0.0");
		expect(notice.get('[data-action="release-notes"]').attributes()).toMatchObject({
			href: update.url,
			target: "_blank",
			rel: "noopener noreferrer",
		});
	});

	test("a page left open shows a release found since it loaded, once it's back in view", async () => {
		const { wrapper, api } = await mountApp("/", {
			applets: [applet],
			version: "2.0.0",
			updateCheck: true,
			checkResult: { ok: true, update },
		});
		expect(wrapper.find(NOTICE).exists()).toBe(false);

		await api.updateCheck.now();
		document.dispatchEvent(new Event("visibilitychange"));
		await settle();
		expect(wrapper.get(NOTICE).get('[data-update="version"]').text()).toBe("2.0.1");
	});

	describe("updating (ADR-0047)", () => {
		afterEach(() => reload.mockClear());
		const reload = spyOn(page, "reload").mockImplementation(() => {});

		test("in the desktop app, installs the version it shows and reloads once the new one answers", async () => {
			const { wrapper, api } = await mountApp("/", { ...behind, updates: "in-app" });
			const installed = spyOn(api, "installUpdate");
			expect(wrapper.find('[data-update="docker"]').exists()).toBe(false);
			await wrapper.get(`${NOTICE} [data-action="install-update"]`).trigger("click");
			await settle();
			expect(installed.mock.calls).toEqual([[update.version]]);
			expect(reload).toHaveBeenCalledTimes(1);
		});

		test.each([
			["how much has come", { received: 12_300_000, total: 31_200_000 }, 0.39, "12.3 of 31.2 MB"],
			[
				"how much, when the size isn't known",
				{ received: 5_000_000, total: null },
				undefined,
				"5.0 MB",
			],
			["that it's checking once it's all there", { received: 10, total: 10 }, 1, "checking it"],
			["that it's starting, before the first bytes", null, 0, "starting the download"],
		] as const)("while it downloads, the bar shows %s", async (_, installProgress, fill, text) => {
			let finish = () => {};
			const { wrapper } = await mountApp("/", {
				...behind,
				updates: "in-app",
				installWaitsFor: new Promise<void>((done) => {
					finish = done;
				}),
				installProgress,
			});
			await wrapper.get(`${NOTICE} [data-action="install-update"]`).trigger("click");
			await settle();
			const bar = wrapper.get('[data-update="progress"]');
			expect(bar.get('[data-update="progress-text"]').text()).toContain(text);
			const now = bar.get('[role="progressbar"]').attributes("aria-valuenow");
			expect(now).toBe(fill === undefined ? undefined : String(Math.round(fill * 100)));
			finish();
			await settle();
		});

		test("says why an update failed, and doesn't reload", async () => {
			const message = "The download didn't match the release's checksum.";
			const { wrapper } = await mountApp("/", {
				...behind,
				updates: "in-app",
				installResult: { ok: false, message },
			});
			await wrapper.get(`${NOTICE} [data-action="install-update"]`).trigger("click");
			await settle();
			expect(wrapper.get('[data-update="failed"]').text()).toContain(message);
			expect(reload).not.toHaveBeenCalled();
		});

		test("in Docker, shows the pull line in place of the button", async () => {
			const { wrapper } = await mountApp("/", { ...behind, updates: "docker" });
			expect(wrapper.get('[data-update="docker"] [data-copy] code').text()).toBe(DOCKER_PULL);
			expect(wrapper.find('[data-action="install-update"]').exists()).toBe(false);
		});

		test("otherwise, offers neither", async () => {
			const { wrapper } = await mountApp("/", behind);
			expect(wrapper.find('[data-action="install-update"]').exists()).toBe(false);
			expect(wrapper.find('[data-update="docker"]').exists()).toBe(false);
		});
	});

	test("dismisses the version it shows, and stays gone on the next screen", async () => {
		const { wrapper, router, api } = await mountApp("/", behind);
		const dismissed = spyOn(api, "dismissUpdate");
		await wrapper.get(`${NOTICE} [data-action="dismiss-update"]`).trigger("click");
		await settle();
		// The server keeps a dismissal as sent, so an older version here would bring the notice back.
		expect(dismissed.mock.calls).toEqual([[update.version]]);
		expect(wrapper.find(NOTICE).exists()).toBe(false);

		await router.push("/settings");
		await settle();
		expect(wrapper.find('[data-service="plex"]').exists()).toBe(true);
		expect(wrapper.find(NOTICE).exists()).toBe(false);
	});

	test("sits below the exposure banner, the two sharing the grid row above the breadcrumb bar", async () => {
		const exposure = { at: Date.now() - 60_000, address: "203.0.113.9" };
		const { wrapper } = await mountApp("/", { ...behind, exposure });
		const shown = wrapper.findAll(`[data-banner="exposed"], ${NOTICE}`);
		expect(
			shown.map((each) => each.attributes("data-banner") ?? each.attributes("data-notice")),
		).toEqual(["exposed", "update"]);

		// The bar and the body are placed by row, so anything shown above them must be one grid item.
		const [row, bar, body, ...others] = wrapper.get(".main").element.children;
		expect(shown.every((each) => each.element.parentElement === row)).toBe(true);
		expect(bar).toBe(wrapper.get("header.bar").element);
		expect(body).toBe(wrapper.get(".body").element);
		expect(others).toEqual([]);
	});

	test("is absent when the check has found nothing newer", async () => {
		const { wrapper } = await mountApp("/", { ...behind, update: undefined });
		expect(wrapper.find(NOTICE).exists()).toBe(false);
	});
});

describe("the router", () => {
	test("has a route for every phase 1 screen", async () => {
		const { router } = await mountApp("/", { applets: [applet] });
		const names = [
			"/welcome",
			"/",
			"/applets/new",
			"/applets/a1",
			"/runs/r1",
			"/settings",
			"/services/spotify",
			"/services/plex",
		].map((path) => router.resolve(path).name);
		expect(names).toEqual([
			"first-run",
			"applets",
			"new-applet",
			"builder",
			"run",
			"settings",
			"wizard",
			"wizard",
		]);
	});
});

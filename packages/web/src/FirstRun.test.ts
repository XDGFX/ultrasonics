import { afterEach, describe, expect, test } from "bun:test";
import { mountApp, settle } from "../test/mount-app.ts";
import type { AppletDraft } from "./api-client.ts";
import { deduplicate, plex, spotify } from "./fake-catalogue.ts";

afterEach(() => {
	document.body.innerHTML = "";
});

const draft: AppletDraft = {
	name: "weekly",
	enabled: true,
	definition: {
		inputs: [{ plugin: "spotify", settings: { source: "all" } }],
		modifiers: [],
		outputs: [{ plugin: "plex", settings: {} }],
	},
};

describe("first run", () => {
	test("stands in for the applet list while the account has no applets", async () => {
		const { router } = await mountApp("/");
		expect(router.currentRoute.value.name).toBe("first-run");
	});

	test("opens on the mosaic, with the static lockup standing in below full size", async () => {
		const { wrapper } = await mountApp("/welcome");
		const logos = wrapper.findAll('[role="img"][aria-label="ultrasonics"]');
		expect(logos.map((logo) => logo.attributes("data-logo"))).toEqual(["mosaic", "lockup"]);
	});

	test("offers making an applet as the one next step, with no service to connect first", async () => {
		const { wrapper } = await mountApp("/welcome", { plugins: [spotify, deduplicate, plex] });
		expect(wrapper.findAll('a[href^="/services/"]')).toHaveLength(0);
		expect(wrapper.get("[data-start]").attributes("href")).toBe("/applets/new/guided");
	});

	test("gives way to the list once an applet exists", async () => {
		const { router, api } = await mountApp("/welcome");
		await api.applets.create(draft);
		await router.push("/settings");
		await router.push("/welcome");
		await settle();
		expect(router.currentRoute.value.name).toBe("applets");
	});
});

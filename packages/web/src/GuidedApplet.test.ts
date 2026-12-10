import { afterEach, describe, expect, test } from "bun:test";
import { mountApp, settle } from "../test/mount-app.ts";

afterEach(() => {
	document.body.innerHTML = "";
	sessionStorage.clear();
});

type Mounted = Awaited<ReturnType<typeof mountApp>>;
type Wrapper = Mounted["wrapper"];

const PATH = "/applets/new/guided";
const card = (wrapper: Wrapper) => wrapper.get("[data-card]").attributes("data-card");

async function click(wrapper: Wrapper, selector: string) {
	await wrapper.get(selector).trigger("click");
	await settle();
}

/** Spotify in, nothing changed, plex out: plex is connected, spotify isn't unless the seed says so. */
const open = (grants: Record<string, { kind: "connected" }> = {}) =>
	mountApp(PATH, { grants: { plex: { kind: "connected" }, ...grants } });

async function answerUpToWhen(wrapper: Wrapper) {
	await click(wrapper, '[data-offer="playlist-folder"]');
	await click(wrapper, "[data-next]");
	await click(wrapper, "[data-skip]");
	await click(wrapper, '[data-offer="plex"]');
	await click(wrapper, "[data-next]");
}

describe("the guided first applet", () => {
	test("asks one question at a time and saves what was answered", async () => {
		const { wrapper, api } = await open();
		expect(card(wrapper)).toBe("input");
		await answerUpToWhen(wrapper);
		expect(card(wrapper)).toBe("when");
		await click(wrapper, '[data-when="manual"]');
		await click(wrapper, "[data-next]");
		await click(wrapper, "[data-save]");

		expect(card(wrapper)).toBe("saved");
		const [created] = await api.applets.list();
		expect(created?.name).toBe("playlist-folder to plex");
		expect(created?.definition.inputs.map((slot) => slot.plugin)).toEqual(["playlist-folder"]);
		expect(created?.definition.modifiers).toEqual([]);
		expect(created?.definition.outputs.map((slot) => slot.plugin)).toEqual(["plex"]);
		expect(wrapper.get("[data-open-builder]").attributes("href")).toBe(`/applets/${created?.id}`);
	});

	test("won't move on from a plugin whose service isn't connected", async () => {
		const { wrapper } = await open();
		await click(wrapper, '[data-offer="spotify"]');
		expect(wrapper.find("[data-needs-service]").exists()).toBe(true);
		expect(wrapper.get("[data-next]").attributes("disabled")).toBeDefined();
		expect(wrapper.get("[data-service-link]").attributes("href")).toBe("/services/spotify");
	});

	test("comes back from connecting a service to the same step, with the answers so far", async () => {
		const { wrapper, router } = await open();
		await click(wrapper, '[data-offer="spotify"]');
		await click(wrapper, "[data-service-link]");
		expect(router.currentRoute.value.name).toBe("wizard");
		await click(wrapper, "[data-connect]");
		await click(wrapper, "[data-back-to-builder]");

		expect(router.currentRoute.value.path).toBe(PATH);
		expect(card(wrapper)).toBe("input");
		expect(wrapper.get('[data-offer="spotify"]').classes()).toContain("sel");
		expect(wrapper.find("[data-needs-service]").exists()).toBe(false);
		expect(wrapper.get("[data-next]").attributes("disabled")).toBeUndefined();
	});

	test("creates the schedule it was given on save", async () => {
		const { wrapper, api } = await open();
		await answerUpToWhen(wrapper);
		await click(wrapper, '[data-when="schedule"]');
		expect(wrapper.find("[data-time-zone]").exists()).toBe(true);
		await click(wrapper, "[data-next]");
		await click(wrapper, "[data-save]");
		const [created] = await api.applets.list();
		expect((await api.applets.get(created?.id ?? "")).schedule?.kind).toBe("interval");
	});

	test("creates a webhook on save and shows its url once", async () => {
		const { wrapper, api } = await open();
		await answerUpToWhen(wrapper);
		await click(wrapper, '[data-when="webhook"]');
		await click(wrapper, "[data-next]");
		await click(wrapper, "[data-save]");
		const [created] = await api.applets.list();
		expect(created?.hasWebhook).toBe(true);
		expect(wrapper.get("[data-copy] code").text()).toMatch(/\/api\/hooks\/[\w-]{43}$/);
		expect(wrapper.find("[data-shown-once]").exists()).toBe(true);
	});

	test("hands what was chosen to the full builder", async () => {
		const { wrapper, router } = await open();
		await answerUpToWhen(wrapper);
		await click(wrapper, "[data-to-builder]");
		expect(router.currentRoute.value.name).toBe("new-applet");
		expect(
			wrapper.findAll('[data-column="inputs"] [data-slot] .title').map((title) => title.text()),
		).toEqual([expect.stringContaining("playlist-folder")]);
		expect(wrapper.findAll('[data-column="outputs"] [data-slot]')).toHaveLength(1);
	});
});

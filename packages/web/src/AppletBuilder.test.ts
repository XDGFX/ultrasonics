import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { Component } from "@ultrasonics/plugin-sdk";
import { MAX_SCHEDULE_COUNT } from "@ultrasonics/server/api";
import { mountApp, settle } from "../test/mount-app.ts";
import type { FakeApplet, FakeSeed } from "./fake-api.ts";
import { sentenceText, sentence as writeSentence } from "./sentence.ts";

afterEach(() => {
	document.body.innerHTML = "";
});

type Mounted = Awaited<ReturnType<typeof mountApp>>;
type Wrapper = Mounted["wrapper"];

const applet: FakeApplet = {
	id: "a1",
	name: "weekly",
	enabled: true,
	definition: {
		inputs: [
			{ plugin: "spotify", settings: { source: "chosen", playlists: "1AbCdEfGhIjKlMnOpQrStU" } },
		],
		modifiers: [{ plugin: "deduplicate", settings: {} }],
		outputs: [{ plugin: "plex", settings: { update: "replace" } }],
	},
	schedule: null,
	hasWebhook: false,
};

const open = (seed: Partial<FakeSeed> = {}, path = "/applets/a1") =>
	mountApp(path, { applets: [applet], grants: { plex: { kind: "connected" } }, ...seed });

const slots = (wrapper: Wrapper, component: Component) =>
	wrapper.findAll(`[data-column="${component}"] [data-slot]`);

const placed = (wrapper: Wrapper, component: Component, index: number) => {
	const found = slots(wrapper, component)[index];
	if (!found) throw new Error(`no ${component} placed ${index}`);
	return found;
};

async function click(wrapper: Wrapper, selector: string, label?: string) {
	const found = wrapper
		.findAll(selector)
		.find((candidate) => label === undefined || candidate.text() === label);
	if (!found) throw new Error(`nothing matches ${selector} ${label ?? ""}`);
	await found.trigger("click");
	await settle();
}

const sentence = (wrapper: Wrapper) => wrapper.get(".sentence").text();

async function save(wrapper: Wrapper) {
	await click(wrapper, "button", "save");
}

describe("the builder", () => {
	test("reads the applet as its sentence over the four columns, kept current as it changes", async () => {
		const { wrapper, api } = await open();
		const plugins = await api.plugins();
		const expected = (definition: FakeApplet["definition"]) =>
			sentenceText(writeSentence({ ...applet, definition }, plugins));
		expect(wrapper.findAll(".col").map((column) => column.attributes("data-column"))).toEqual([
			"inputs",
			"modifiers",
			"outputs",
			"when",
		]);
		expect(sentence(wrapper)).toBe(expected(applet.definition));
		await click(wrapper, '[data-column="modifiers"] [data-slot] button[title="remove"]');
		expect(sentence(wrapper)).toBe(expected({ ...applet.definition, modifiers: [] }));
	});

	test("shows each slot's name, version and a one-line summary", async () => {
		const { wrapper } = await open();
		const spotify = placed(wrapper, "inputs", 0);
		expect(spotify.get(".title").text()).toContain("spotify");
		expect(spotify.get(".version").text()).toBe("v2.0.0");
		expect(spotify.get(".summary").text()).toBe("chosen · 1AbCdEfGhIjKlMnOpQrStU");
		expect(placed(wrapper, "modifiers", 0).get(".summary").text()).toBe("removes repeated songs");
	});

	test("offers only the plugins implementing a column's component", async () => {
		const { wrapper } = await open();
		const offered = async (component: Component) => {
			await click(wrapper, `[data-column="${component}"] [data-add]`);
			return wrapper.findAll(".panel [data-offer]").map((offer) => offer.attributes("data-offer"));
		};
		expect(await offered("inputs")).toEqual(["spotify", "playlist-folder"]);
		expect(await offered("modifiers")).toEqual(["deduplicate"]);
		expect(await offered("outputs")).toEqual(["plex"]);
	});

	test("adds a plugin with its defaults, reorders and removes slots, and saves the order", async () => {
		const { wrapper, api } = await open();
		await click(wrapper, '[data-column="inputs"] [data-add]');
		await click(wrapper, ".panel [data-offer]");
		expect(slots(wrapper, "inputs")).toHaveLength(2);

		await placed(wrapper, "inputs", 0).get('button[title="move down"]').trigger("click");
		await click(wrapper, '[data-column="modifiers"] [data-slot] button[title="remove"]');
		await save(wrapper);

		const saved = await api.applets.get("a1");
		expect(saved.definition.inputs).toEqual([
			{ plugin: "spotify", settings: { source: "all" } },
			{ plugin: "spotify", settings: { source: "chosen", playlists: "1AbCdEfGhIjKlMnOpQrStU" } },
		]);
		expect(saved.definition.modifiers).toEqual([]);
	});

	test("opens a slot's instance settings in the side panel, and saves what is edited there", async () => {
		const { wrapper, api } = await open();
		await click(wrapper, '[data-column="inputs"] [data-slot] .select');
		const names = wrapper.get('.panel input[name="playlists"]');
		expect((names.element as HTMLInputElement).value).toBe("1AbCdEfGhIjKlMnOpQrStU");
		await names.setValue("2BcDeFgHiJkLmNoPqRsTuV");
		expect(placed(wrapper, "inputs", 0).get(".summary").text()).toBe(
			"chosen · 2BcDeFgHiJkLmNoPqRsTuV",
		);
		await save(wrapper);
		expect((await api.applets.get("a1")).definition.inputs[0]?.settings).toEqual({
			source: "chosen",
			playlists: "2BcDeFgHiJkLmNoPqRsTuV",
		});
	});

	test("says a slot with no settings has none", async () => {
		const { wrapper } = await open();
		await click(wrapper, '[data-column="modifiers"] [data-slot] .select');
		expect(wrapper.find(".panel [data-no-settings]").exists()).toBe(true);
		expect(wrapper.find(".panel form").exists()).toBe(false);
	});

	test("links a slot whose service isn't connected to its wizard", async () => {
		const { wrapper } = await open();
		expect(placed(wrapper, "inputs", 0).find("[data-needs-service]").exists()).toBe(true);
		expect(placed(wrapper, "outputs", 0).find("[data-needs-service]").exists()).toBe(false);
		await click(wrapper, '[data-column="inputs"] [data-slot] .select');
		expect(wrapper.get(".panel [data-service-link]").attributes("href")).toBe("/services/spotify");
	});

	describe("connecting a service from the builder", () => {
		afterEach(() => sessionStorage.clear());

		async function connectSpotifyAndReturn(wrapper: Wrapper, router: Mounted["router"]) {
			await click(wrapper, '[data-column="inputs"] [data-slot] .select');
			await click(wrapper, ".panel [data-service-link]");
			expect(router.currentRoute.value.name).toBe("wizard");
			expect(wrapper.find('[role="alertdialog"]').exists()).toBe(false);
			await click(wrapper, "[data-connect]");
			await click(wrapper, "[data-back-to-builder]");
		}

		test("returns to an existing applet with its unsaved edits", async () => {
			const { wrapper, router } = await open();
			await wrapper.get('input[name="applet-name"]').setValue("changed");
			await connectSpotifyAndReturn(wrapper, router);

			expect(router.currentRoute.value.path).toBe("/applets/a1");
			expect(router.currentRoute.value.query).toEqual({});
			expect((wrapper.get('input[name="applet-name"]').element as HTMLInputElement).value).toBe(
				"changed",
			);
			expect(placed(wrapper, "inputs", 0).find("[data-needs-service]").exists()).toBe(false);
		});

		test("returns to a new applet with what was placed, and restores it only once", async () => {
			const { wrapper, router } = await mountApp("/applets/new");
			await click(wrapper, '[data-column="inputs"] [data-add]');
			await click(wrapper, ".panel [data-offer]");
			await connectSpotifyAndReturn(wrapper, router);
			expect(router.currentRoute.value.path).toBe("/applets/new");
			expect(slots(wrapper, "inputs").map((slot) => slot.get(".title").text())).toEqual([
				expect.stringContaining("spotify"),
			]);

			const leaving = router.push("/settings");
			await settle();
			await click(wrapper, '[role="alertdialog"] button', "leave");
			await leaving;
			await router.push({ name: "new-applet", query: { restore: "1" } });
			await settle();
			expect(slots(wrapper, "inputs")).toHaveLength(0);
		});
	});

	test("places each issue a save returns on its slot and field", async () => {
		const { wrapper, api } = await open();
		await click(wrapper, '[data-column="inputs"] [data-slot] .select');
		await wrapper.get('.panel input[name="playlists"]').setValue("");
		await click(wrapper, '[data-column="outputs"] [data-slot] .select');
		await save(wrapper);

		expect(placed(wrapper, "inputs", 0).attributes("data-issues")).toBe("1");
		expect(placed(wrapper, "outputs", 0).attributes("data-issues")).toBe("0");
		await click(wrapper, '[data-column="inputs"] [data-slot] .select');
		const field = wrapper.get('.panel input[name="playlists"]').element.closest(".field");
		expect(field?.querySelector(".issue")?.textContent).toBeTruthy();
		expect((await api.applets.get("a1")).definition.inputs[0]?.settings).toEqual(
			applet.definition.inputs[0]?.settings,
		);
	});

	test("edits the name and the enabled toggle, and save sends them", async () => {
		const { wrapper, api } = await open();
		await wrapper.get('input[name="applet-name"]').setValue("monday mix");
		await wrapper.get('input[name="applet-enabled"]').setValue(false);
		await save(wrapper);
		expect(await api.applets.get("a1")).toMatchObject({ name: "monday mix", enabled: false });
	});

	test("creates a new applet on save and moves to its address", async () => {
		const { wrapper, api, router } = await mountApp("/applets/new");
		await click(wrapper, '[data-column="inputs"] [data-add]');
		await click(wrapper, ".panel [data-offer]");
		await click(wrapper, '[data-column="outputs"] [data-add]');
		await click(wrapper, ".panel [data-offer]");
		await save(wrapper);
		const [created] = await api.applets.list();
		expect(created?.definition.outputs.map((slot) => slot.plugin)).toEqual(["plex"]);
		expect(router.currentRoute.value.path).toBe(`/applets/${created?.id}`);
	});

	describe("the schedule", () => {
		const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

		test("takes unit, count and anchor, and saves them with the browser's time zone shown", async () => {
			const { wrapper, api } = await open();
			await click(wrapper, '[data-column="when"] [data-add="schedule"]');
			expect(wrapper.get(".panel [data-time-zone]").text()).toContain(zone);
			await wrapper.get('.panel select[name="unit"]').setValue("week");
			await wrapper.get('.panel input[name="count"]').setValue("2");
			await wrapper.get('.panel input[name="date"]').setValue("2026-11-01");
			await wrapper.get('.panel input[name="time"]').setValue("03:00");
			expect(sentence(wrapper)).toEndWith(", every 2 weeks from 01 nov at 03:00");
			await save(wrapper);
			expect((await api.applets.get("a1")).schedule).toEqual({
				kind: "interval",
				unit: "week",
				count: 2,
				anchor: "2026-11-01T03:00:00",
				timeZone: zone,
			});
		});

		test.each([
			["below 1", "day", 0],
			["beyond a year of hours", "hour", MAX_SCHEDULE_COUNT.hour + 1],
			["beyond a year of weeks", "week", MAX_SCHEDULE_COUNT.week + 1],
		])("won't save a count %s", async (_, unit, count) => {
			const { wrapper, api } = await open();
			await click(wrapper, '[data-column="when"] [data-add="schedule"]');
			await wrapper.get('.panel select[name="unit"]').setValue(unit);
			await wrapper.get('.panel input[name="count"]').setValue(String(count));
			await save(wrapper);
			const field = wrapper.get('.panel input[name="count"]').element.closest(".field");
			expect(field?.querySelector(".issue")?.textContent).toBeTruthy();
			expect((await api.applets.get("a1")).schedule).toBeNull();
		});

		test("moves a new applet to its address even when its schedule is refused", async () => {
			const { wrapper, api, router } = await mountApp("/applets/new");
			const refusal = { path: ["anchor"], message: "not a time" };
			api.triggers.setSchedule = async () => ({ ok: false, issues: [refusal] });
			await click(wrapper, '[data-column="when"] [data-add="schedule"]');
			await save(wrapper);
			const [created] = await api.applets.list();
			expect(router.currentRoute.value.path).toBe(`/applets/${created?.id}`);
			expect(wrapper.find(".panel [data-time-zone]").exists()).toBe(true);
		});

		describe("kept to another zone", () => {
			const elsewhere = zone === "UTC" ? "Asia/Tokyo" : "UTC";
			const imported = () =>
				open({
					applets: [
						{
							...applet,
							schedule: {
								kind: "interval",
								unit: "day",
								count: 1,
								anchor: "2026-11-01T07:30:00",
								timeZone: elsewhere,
							},
						},
					],
				});

			test("shows its own zone, and that a change moves it to the browser's", async () => {
				const { wrapper } = await imported();
				await click(wrapper, '[data-column="when"] [data-trigger="schedule"] .select');
				expect(wrapper.get(".panel [data-time-zone]").text()).toContain(elsewhere);
				expect(wrapper.get(".panel [data-rezone]").text()).toContain(zone);

				await wrapper.get('.panel input[name="time"]').setValue("08:00");
				expect(wrapper.get(".panel [data-time-zone]").text()).toContain(zone);
				expect(wrapper.find(".panel [data-rezone]").exists()).toBe(false);
			});

			test("keeps its zone when opened and left unchanged", async () => {
				const { wrapper, api } = await imported();
				const setSchedule = spyOn(api.triggers, "setSchedule");
				await click(wrapper, '[data-column="when"] [data-trigger="schedule"] .select');
				expect(wrapper.get(".run-now").attributes("disabled")).toBeUndefined();
				await save(wrapper);
				expect(setSchedule).not.toHaveBeenCalled();
				expect((await api.applets.get("a1")).schedule?.timeZone).toBe(elsewhere);
			});
		});

		test("can be removed", async () => {
			const { wrapper, api } = await open({
				applets: [
					{
						...applet,
						schedule: {
							kind: "interval",
							unit: "day",
							count: 1,
							anchor: "2026-11-01T07:00:00",
							timeZone: zone,
						},
					},
				],
			});
			expect(sentence(wrapper)).toEndWith(", every day at 07:00");
			await click(wrapper, '[data-column="when"] [data-trigger="schedule"] .select');
			await click(wrapper, ".panel button", "remove schedule");
			await save(wrapper);
			expect((await api.applets.get("a1")).schedule).toBeNull();
		});
	});

	describe("the webhook", () => {
		test("shows its url with the token once, with a copy button", async () => {
			const first = await open();
			await click(first.wrapper, '[data-column="when"] [data-add="webhook"]');
			const url = first.wrapper.get(".panel [data-copy] code").text();
			// ADR-0018 §5: the token alone names the applet, so the URL carries no applet id.
			expect(url).toMatch(/\/api\/hooks\/[\w-]{43}$/);
			expect(first.wrapper.find(".panel [data-shown-once]").exists()).toBe(true);
			expect(sentence(first.wrapper)).toEndWith(", on webhook");

			await click(first.wrapper, '[data-column="when"] [data-trigger="webhook"] .select');
			expect(first.wrapper.find(".panel [data-copy]").exists()).toBe(true);
			await first.router.push("/settings");
			await first.router.push("/applets/a1");
			await settle();
			await click(first.wrapper, '[data-column="when"] [data-trigger="webhook"] .select');
			expect(first.wrapper.find(".panel [data-copy]").exists()).toBe(false);
		});

		const newWithInputAndOutput = async () => {
			const mounted = await mountApp("/applets/new");
			await click(mounted.wrapper, '[data-column="inputs"] [data-add]');
			await click(mounted.wrapper, ".panel [data-offer]");
			await click(mounted.wrapper, '[data-column="outputs"] [data-add]');
			await click(mounted.wrapper, ".panel [data-offer]");
			return mounted;
		};

		test("added before the first save, is created by it and its url shown", async () => {
			const { wrapper, api } = await newWithInputAndOutput();
			await click(wrapper, '[data-column="when"] [data-add="webhook"]');
			expect(wrapper.find(".panel [data-pending-webhook]").exists()).toBe(true);
			expect(sentence(wrapper)).toEndWith(", on webhook");

			await save(wrapper);
			const [created] = await api.applets.list();
			expect(created?.hasWebhook).toBe(true);
			expect(wrapper.get(".panel [data-copy] code").text()).toMatch(/\/api\/hooks\/[\w-]{43}$/);
		});

		test("removed before the first save, creates nothing", async () => {
			const { wrapper, api } = await newWithInputAndOutput();
			await click(wrapper, '[data-column="when"] [data-add="webhook"]');
			await click(wrapper, ".panel button", "remove webhook");
			await save(wrapper);
			const [created] = await api.applets.list();
			expect(created?.hasWebhook).toBe(false);
		});

		test("can be regenerated, showing a new token, or removed", async () => {
			const { wrapper, api } = await open({ applets: [{ ...applet, hasWebhook: true }] });
			await click(wrapper, '[data-column="when"] [data-trigger="webhook"] .select');
			await click(wrapper, ".panel button", "regenerate");
			expect(wrapper.get(".panel [data-copy] code").text()).toMatch(/\/api\/hooks\/[\w-]{43}$/);

			await click(wrapper, ".panel button", "remove webhook");
			expect((await api.applets.get("a1")).hasWebhook).toBe(false);
			expect(wrapper.find('[data-column="when"] [data-trigger="webhook"]').exists()).toBe(false);
		});
	});

	describe("leaving with unsaved changes", () => {
		test("asks first, and stays when told to", async () => {
			const { wrapper, router } = await open();
			await wrapper.get('input[name="applet-name"]').setValue("changed");
			const leaving = router.push("/settings");
			await settle();
			expect(wrapper.find('[role="alertdialog"]').exists()).toBe(true);
			await click(wrapper, '[role="alertdialog"] button', "stay");
			await leaving;
			expect(router.currentRoute.value.path).toBe("/applets/a1");
			expect(wrapper.find('[role="alertdialog"]').exists()).toBe(false);
		});

		test("leaves when told to", async () => {
			const { wrapper, router } = await open();
			await wrapper.get('input[name="applet-name"]').setValue("changed");
			const leaving = router.push("/settings");
			await settle();
			await click(wrapper, '[role="alertdialog"] button', "leave");
			await leaving;
			expect(router.currentRoute.value.path).toBe("/settings");
		});

		test("doesn't ask once the changes are saved", async () => {
			const { wrapper, router } = await open();
			await wrapper.get('input[name="applet-name"]').setValue("changed");
			await save(wrapper);
			await router.push("/settings");
			await settle();
			expect(router.currentRoute.value.path).toBe("/settings");
		});
	});
});

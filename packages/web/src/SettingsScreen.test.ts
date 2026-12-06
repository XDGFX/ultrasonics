import { afterEach, describe, expect, test } from "bun:test";
import { mountApp, settle } from "../test/mount-app.ts";
import { catalogue, playlistFolder, plex, READABLE_FOLDER } from "./fake-catalogue.ts";
import { wizardAction } from "./service-status.ts";

afterEach(() => {
	document.body.innerHTML = "";
});

type Wrapper = Awaited<ReturnType<typeof mountApp>>["wrapper"];

const serviceRow = (wrapper: Wrapper, service: string) =>
	wrapper.get(`[data-service="${service}"]`);

describe("settings", () => {
	test("lists each service with its status, the plugins using it, and a way into its wizard", async () => {
		const { wrapper } = await mountApp("/settings", {
			grants: {
				plex: { kind: "connected" },
				spotify: {
					kind: "failed",
					failure: { service: "spotify", code: "reconnect", message: "the grant was revoked" },
				},
			},
		});
		const plex = serviceRow(wrapper, "plex");
		expect(plex.get(".st").attributes("data-status")).toBe("connected");
		expect(plex.text()).toContain("used by plex");
		expect(plex.get(".tag").attributes("data-needs-action")).toBe("false");
		expect(plex.get(".acts a").text()).toBe(wizardAction.connected);
		expect(plex.get(".acts a").attributes("href")).toBe("/services/plex");

		const spotify = serviceRow(wrapper, "spotify");
		expect(spotify.get(".st").attributes("data-status")).toBe("failed");
		expect(spotify.text()).toContain("the grant was revoked");
		expect(spotify.get(".tag").attributes("data-needs-action")).toBe("true");
		expect(spotify.get(".acts a").text()).toBe(wizardAction.failed);
		expect(spotify.get(".acts a").attributes("href")).toBe("/services/spotify");
	});

	test("offers connect, not reconnect, for a service never connected", async () => {
		const { wrapper } = await mountApp("/settings");
		const spotify = serviceRow(wrapper, "spotify");
		expect(spotify.get(".st").attributes("data-status")).toBe("not-connected");
		expect(spotify.get(".acts a").text()).toBe(wizardAction["not-connected"]);
	});

	test("lists only the plugins that have persistent settings or a check", async () => {
		const { persistentSettings: _, ...checkOnly } = { ...playlistFolder, name: "check-only" };
		const { wrapper } = await mountApp("/settings", { plugins: [...catalogue, checkOnly] });
		expect(wrapper.findAll("[data-plugin]").map((row) => row.attributes("data-plugin"))).toEqual([
			plex.name,
			playlistFolder.name,
			checkOnly.name,
		]);
	});

	const openPlugin = async (wrapper: Wrapper, name: string) => {
		await wrapper.get(`[data-plugin="${name}"] button`).trigger("click");
		await settle();
	};

	test("offers a check only for a plugin with a test() and no service", async () => {
		const { wrapper } = await mountApp("/settings");
		await openPlugin(wrapper, plex.name);
		expect(wrapper.find(".panel [data-check]").exists()).toBe(false);
		await openPlugin(wrapper, playlistFolder.name);
		expect(wrapper.find(".panel [data-check]").exists()).toBe(true);
	});

	test("shows ok, or the code and message, after a check", async () => {
		const { wrapper } = await mountApp("/settings", {
			settings: { [playlistFolder.name]: { folder: READABLE_FOLDER } },
		});
		await openPlugin(wrapper, playlistFolder.name);
		await wrapper.get(".panel [data-check]").trigger("click");
		await settle();
		expect(wrapper.get(".panel [data-check-result]").attributes("data-check-result")).toBe("ok");

		await wrapper.get('.panel input[name="folder"]').setValue("/elsewhere");
		await wrapper.get(".panel form").trigger("submit");
		await settle();
		await wrapper.get(".panel [data-check]").trigger("click");
		await settle();
		const failed = wrapper.get(".panel [data-check-result]");
		const expected = playlistFolder.test?.({ folder: "/elsewhere" });
		if (expected?.ok !== false) throw new Error("the fixture's check should fail");
		expect(failed.attributes("data-check-result")).toBe(expected.code);
		expect(failed.text()).toContain(expected.message);
	});

	test("shows the issues of settings a check couldn't use", async () => {
		const { wrapper } = await mountApp("/settings", {
			settings: { [playlistFolder.name]: { folder: "" } },
		});
		await openPlugin(wrapper, playlistFolder.name);
		await wrapper.get(".panel [data-check]").trigger("click");
		await settle();
		expect(wrapper.get(".panel [data-check-result]").attributes("data-check-result")).toBe(
			"issues",
		);
	});

	test("opens a plugin's stored settings in the side panel and saves them through the API", async () => {
		const { wrapper, api } = await mountApp("/settings", {
			settings: { plex: { library: "music" } },
		});
		await wrapper.get('[data-plugin="plex"] button').trigger("click");
		await settle();
		const input = wrapper.get('.panel input[name="library"]');
		expect((input.element as HTMLInputElement).value).toBe("music");

		await input.setValue("audiobooks");
		await wrapper.get(".panel form").trigger("submit");
		await settle();
		expect(wrapper.find(".panel [data-saved]").exists()).toBe(true);
		expect((await api.settings.get("plex")).value).toEqual({ library: "audiobooks" });
	});

	test("shows the issues of a stored value that no longer parses", async () => {
		const { wrapper } = await mountApp("/settings", { settings: { plex: { library: 7 } } });
		await wrapper.get('[data-plugin="plex"] button').trigger("click");
		await settle();
		const field = wrapper.get('.panel input[name="library"]').element.closest(".field");
		expect(field?.querySelector(".issue")?.textContent).toBeTruthy();
		expect(wrapper.get('.panel button[type="submit"]').attributes("disabled")).toBeDefined();
	});
});

test("the settings screen shows the version the server reports", async () => {
	const { wrapper } = await mountApp("/settings", { version: "2.0.0-beta.1" });
	expect(wrapper.get("[data-version]").text()).toBe("ultrasonics 2.0.0-beta.1");
});

test.each([
	["on, with the setting that turns it off", true],
	["off", false],
])(
	"the settings screen says the update check is %s, beneath the version",
	async (_, updateCheck) => {
		const { wrapper } = await mountApp("/settings", { version: "2.0.0", updateCheck });
		const line = wrapper.get("[data-update-check]");
		expect(line.attributes("data-update-check")).toBe(updateCheck ? "on" : "off");
		expect(line.find("code").exists()).toBe(updateCheck);
		expect(wrapper.get("[data-version]").element.nextElementSibling).toBe(line.element);
	},
);

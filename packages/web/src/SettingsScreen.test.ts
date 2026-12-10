import { afterEach, describe, expect, test } from "bun:test";
import { mountApp, settle } from "../test/mount-app.ts";
import type { AuthSourceSettings, NetworkAccess } from "./api-client.ts";
import { catalogue, playlistFolder, plex, READABLE_FOLDER } from "./fake-catalogue.ts";
import {
	NETWORK_ACCESS_SETTING,
	networkAccessChoices,
	SAVED_FOR_NEXT_START,
} from "./network-access.ts";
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

	test("closes the side panel, saved or not", async () => {
		const { wrapper } = await mountApp("/settings");
		await wrapper.get('[data-plugin="plex"] button').trigger("click");
		await settle();
		await wrapper.get(".panel form").trigger("submit");
		await settle();

		await wrapper.get(".panel [data-close]").trigger("click");
		await settle();
		expect(wrapper.find(".panel").exists()).toBe(false);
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

const unfixed = { source: false, trustedProxies: false, proxyUserHeader: false };
const onProxy: AuthSourceSettings = {
	source: "proxy",
	trustedProxies: ["172.30.0.2", "10.0.0.0/8"],
	proxyUserHeader: "X-User",
	fixed: unfixed,
};

describe("the auth source", () => {
	const row = (wrapper: Wrapper) => wrapper.get("[data-auth-source]");

	test.each([
		["bootstrapped", undefined],
		["proxy", onProxy],
	] as const)(
		"the row after the plugins names the source in use: %s",
		async (source, authSource) => {
			const { wrapper } = await mountApp("/settings", authSource ? { authSource } : {});
			expect(row(wrapper).attributes("data-auth-source")).toBe(source);
			expect(row(wrapper).find("[data-fixed-by]").exists()).toBe(false);
			const plugins = wrapper.findAll("[data-plugin]");
			const lastPlugin = plugins[plugins.length - 1]?.element;
			expect(lastPlugin?.compareDocumentPosition(row(wrapper).element)).toBe(
				Node.DOCUMENT_POSITION_FOLLOWING,
			);
			expect(
				row(wrapper).element.compareDocumentPosition(wrapper.get("[data-version]").element),
			).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
		},
	);

	test("the row says configuration sets the source when it does", async () => {
		const { wrapper } = await mountApp("/settings", {
			authSource: { ...onProxy, fixed: { ...unfixed, source: true } },
		});
		expect(row(wrapper).get("[data-fixed-by]").attributes("data-fixed-by")).toBe("AUTH_SOURCE");
	});

	const openAuthSource = async (wrapper: Wrapper) => {
		await row(wrapper).get("button").trigger("click");
		await settle();
		return wrapper.get(".panel form");
	};
	const proxyFields = '.panel input[name="trustedProxies"], .panel input[name="proxyUserHeader"]';

	test("the panel offers both sources, showing the proxy's fields only with proxy chosen", async () => {
		const { wrapper } = await mountApp("/settings");
		const form = await openAuthSource(wrapper);
		const choices = form.findAll<HTMLInputElement>('input[name="source"]');
		expect(choices.map((choice) => [choice.element.value, choice.element.checked])).toEqual([
			["bootstrapped", true],
			["proxy", false],
		]);
		expect(wrapper.findAll(proxyFields)).toHaveLength(0);

		await form.get('input[value="proxy"]').setValue(true);
		expect(wrapper.findAll(proxyFields)).toHaveLength(2);
	});

	test("the panel fills the proxy's fields with the settings in effect", async () => {
		const { wrapper } = await mountApp("/settings", { authSource: onProxy });
		const form = await openAuthSource(wrapper);
		const value = (name: string) =>
			form.get<HTMLInputElement>(`input[name="${name}"]`).element.value;
		expect(value("trustedProxies")).toBe("172.30.0.2, 10.0.0.0/8");
		expect(value("proxyUserHeader")).toBe("X-User");
	});

	test("warns about locking yourself out only when switching to proxy", async () => {
		const switching = await mountApp("/settings");
		const form = await openAuthSource(switching.wrapper);
		expect(form.find("[data-lockout-note]").exists()).toBe(false);
		await form.get('input[value="proxy"]').setValue(true);
		expect(form.find("[data-lockout-note]").exists()).toBe(true);

		const already = await mountApp("/settings", { authSource: onProxy });
		expect((await openAuthSource(already.wrapper)).find("[data-lockout-note]").exists()).toBe(
			false,
		);
	});

	test("save sends the whole form, says saved, and the row shows what was saved", async () => {
		const { wrapper, api } = await mountApp("/settings");
		const form = await openAuthSource(wrapper);
		await form.get('input[value="proxy"]').setValue(true);
		await form.get('input[name="trustedProxies"]').setValue(" 172.30.0.2,10.0.0.0/8 , ");
		await form.get('input[name="proxyUserHeader"]').setValue("X-User");
		await form.trigger("submit");
		await settle();

		expect(await api.authSource.get()).toEqual(onProxy);
		expect(wrapper.find(".panel [data-saved]").exists()).toBe(true);
		expect(row(wrapper).attributes("data-auth-source")).toBe("proxy");
	});

	test("shows each of the server's issues at its field", async () => {
		const issues = [
			{ path: ["source"], message: "the source issue" },
			{ path: ["trustedProxies", 1], message: "the address issue" },
			{ path: ["proxyUserHeader"], message: "the header issue" },
		];
		const { wrapper } = await mountApp("/settings", {
			authSource: onProxy,
			authSourceRefusal: issues,
		});
		const form = await openAuthSource(wrapper);
		await form.trigger("submit");
		await settle();

		const issuesAt = (selector: string) =>
			form
				.get(selector)
				.findAll(".issue")
				.map((issue) => issue.text());
		expect(issuesAt("fieldset")).toEqual(["the source issue"]);
		expect(issuesAt('.field:has(input[name="trustedProxies"])')).toEqual(["the address issue"]);
		expect(issuesAt('.field:has(input[name="proxyUserHeader"])')).toEqual(["the header issue"]);
		expect(wrapper.find(".panel [data-saved]").exists()).toBe(false);
	});

	test("shows an issue for a hidden proxy field above the form", async () => {
		const issues = [{ path: ["proxyUserHeader"], message: "the header issue" }];
		const { wrapper } = await mountApp("/settings", { authSourceRefusal: issues });
		const form = await openAuthSource(wrapper);
		await form.trigger("submit");
		await settle();
		expect(form.get(".form-issues").text()).toBe("the header issue");
	});

	test("disables each field configuration fixes, naming the setting that does", async () => {
		const fixed = { source: true, trustedProxies: true, proxyUserHeader: true };
		const { wrapper } = await mountApp("/settings", { authSource: { ...onProxy, fixed } });
		const form = await openAuthSource(wrapper);
		expect(form.get("fieldset").attributes("disabled")).toBeDefined();
		for (const name of ["trustedProxies", "proxyUserHeader"]) {
			expect(form.get(`input[name="${name}"]`).attributes("disabled")).toBeDefined();
		}
		expect(form.findAll("[data-fixed-by]").map((note) => note.attributes("data-fixed-by"))).toEqual(
			["AUTH_SOURCE", "TRUSTED_PROXIES", "PROXY_USER_HEADER"],
		);
	});

	test("leaves a field configuration doesn't fix enabled", async () => {
		const { wrapper } = await mountApp("/settings", {
			authSource: { ...onProxy, fixed: { ...unfixed, trustedProxies: true } },
		});
		const form = await openAuthSource(wrapper);
		expect(form.get("fieldset").attributes("disabled")).toBeUndefined();
		expect(form.get('input[name="proxyUserHeader"]').attributes("disabled")).toBeUndefined();
		expect(form.findAll("[data-fixed-by]").map((note) => note.attributes("data-fixed-by"))).toEqual(
			["TRUSTED_PROXIES"],
		);
	});
});

describe("network access", () => {
	const closed: NetworkAccess = { open: false, listeningOpen: false, fixed: false };
	const row = (wrapper: Wrapper) => wrapper.get("[data-network-access]");
	const open = async (wrapper: Wrapper) => {
		await row(wrapper).get("button").trigger("click");
		await settle();
		return wrapper.get(".panel form");
	};
	const [thisComputer, yourNetwork] = networkAccessChoices;

	test("has no row when the build doesn't offer it", async () => {
		const { wrapper } = await mountApp("/settings");
		expect(wrapper.find("[data-network-access]").exists()).toBe(false);
		expect(wrapper.text()).not.toContain("network access:");
	});

	test.each([
		[closed, thisComputer.label],
		[{ ...closed, open: true, listeningOpen: true }, yourNetwork.label],
	])("the row after the auth source names the choice: %o", async (networkAccess, label) => {
		const { wrapper } = await mountApp("/settings", { networkAccess });
		expect(row(wrapper).get("b").text()).toBe(label);
		expect(row(wrapper).find("[data-fixed-by]").exists()).toBe(false);
		expect(row(wrapper).find("[data-next-start]").exists()).toBe(false);
		expect(
			wrapper.get("[data-auth-source]").element.compareDocumentPosition(row(wrapper).element),
		).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
	});

	test("the row says HOST sets it, and that a saved choice waits for the next start", async () => {
		const { wrapper } = await mountApp("/settings", {
			networkAccess: { open: true, listeningOpen: false, fixed: true },
		});
		expect(row(wrapper).get("[data-fixed-by]").attributes("data-fixed-by")).toBe(
			NETWORK_ACCESS_SETTING,
		);
		expect(row(wrapper).find("[data-next-start]").exists()).toBe(true);
	});

	test("the panel offers both choices, with the one in effect chosen", async () => {
		const { wrapper } = await mountApp("/settings", { networkAccess: closed });
		const form = await open(wrapper);
		expect(wrapper.get(".panel h3").text()).toBe("network access");
		const cards = form.findAll(".choice-card");
		expect(cards.map((card) => [card.get("b").text(), card.get(".help").text()])).toEqual(
			networkAccessChoices.map((choice) => [choice.label, choice.help]),
		);
		expect(
			form.findAll<HTMLInputElement>('input[name="open"]').map((input) => input.element.checked),
		).toEqual([true, false]);
		expect(form.get("fieldset").attributes("disabled")).toBeUndefined();
	});

	test("disables a choice HOST fixes, saying so", async () => {
		const { wrapper } = await mountApp("/settings", { networkAccess: { ...closed, fixed: true } });
		const form = await open(wrapper);
		expect(form.get("fieldset").attributes("disabled")).toBeDefined();
		expect(form.get("[data-fixed-by]").attributes("data-fixed-by")).toBe(NETWORK_ACCESS_SETTING);
	});

	test("a save that differs from what it listens on says to open it again", async () => {
		const { wrapper, api } = await mountApp("/settings", { networkAccess: closed });
		const form = await open(wrapper);
		await form.findAll('input[name="open"]')[1]?.setValue(true);
		await form.trigger("submit");
		await settle();

		expect(await api.networkAccess.get()).toEqual({ ...closed, open: true });
		expect(wrapper.get(".panel [data-saved]").text()).toBe(SAVED_FOR_NEXT_START);
		expect(row(wrapper).find("[data-next-start]").exists()).toBe(true);
	});

	test("a save back to what it listens on says saved", async () => {
		const { wrapper } = await mountApp("/settings", {
			networkAccess: { ...closed, open: true },
		});
		const form = await open(wrapper);
		await form.findAll('input[name="open"]')[0]?.setValue(true);
		await form.trigger("submit");
		await settle();

		expect(wrapper.get(".panel [data-saved]").text()).toBe("saved.");
		expect(row(wrapper).find("[data-next-start]").exists()).toBe(false);
	});

	test("shows a refusal at the choice", async () => {
		const issues = [{ path: ["open"], message: "the open issue" }];
		const { wrapper } = await mountApp("/settings", {
			networkAccess: closed,
			networkAccessRefusal: issues,
		});
		const form = await open(wrapper);
		await form.trigger("submit");
		await settle();
		expect(form.get("fieldset .issue").text()).toBe("the open issue");
		expect(wrapper.find(".panel [data-saved]").exists()).toBe(false);
	});
});

test("the settings screen shows the version the server reports", async () => {
	const { wrapper } = await mountApp("/settings", { version: "2.0.0-beta.1" });
	expect(wrapper.get("[data-version]").text()).toBe("ultrasonics 2.0.0-beta.1");
});

describe("updates (ADR-0046)", () => {
	test("the daily check is switched on the settings screen", async () => {
		const { wrapper, api } = await mountApp("/settings", { version: "2.0.0", updateCheck: true });
		const row = wrapper.get("[data-update-check]");
		expect(row.attributes("data-update-check")).toBe("on");

		await wrapper.get('[data-action="switch-update-check"]').trigger("click");
		await settle();
		expect(wrapper.get("[data-update-check]").attributes("data-update-check")).toBe("off");
		expect(await api.updateCheck.get()).toEqual({ on: false, fixed: false });
	});

	test("set by UPDATE_CHECK, it says so and offers no switch, but check now stays", async () => {
		const { wrapper } = await mountApp("/settings", {
			version: "2.0.0",
			updateCheck: true,
			updateCheckSetting: { on: false, fixed: true },
		});
		expect(wrapper.get('[data-fixed-by="UPDATE_CHECK"]').text()).toContain("set by UPDATE_CHECK");
		expect(wrapper.find('[data-action="switch-update-check"]').exists()).toBe(false);
		expect(wrapper.find('[data-action="check-now"]').exists()).toBe(true);
	});

	test("check now finds a release, and the notice shows it without a reload", async () => {
		const update = { version: "2.0.1", url: "https://example.test/notes", publishedAt: null };
		const { wrapper } = await mountApp("/settings", {
			version: "2.0.0",
			updateCheck: true,
			checkResult: { ok: true, update },
		});
		expect(wrapper.find('[data-notice="update"]').exists()).toBe(false);

		await wrapper.get('[data-action="check-now"]').trigger("click");
		await settle();
		expect(wrapper.get("[data-checked]").attributes("data-checked")).toBe("update");
		expect(wrapper.get('[data-notice="update"] [data-update="version"]').text()).toBe("2.0.1");
	});

	test.each([
		["up to date", { ok: true, update: null } as const, "current", "nothing newer than 2.0.0"],
		[
			"failed",
			{ ok: false, message: "GitHub answered 500" } as const,
			"failed",
			"GitHub answered 500",
		],
	])("check now says when it is %s", async (_, checkResult, kind, text) => {
		const { wrapper } = await mountApp("/settings", {
			version: "2.0.0",
			updateCheck: true,
			checkResult,
		});
		await wrapper.get('[data-action="check-now"]').trigger("click");
		await settle();
		const said = wrapper.get("[data-checked]");
		expect(said.attributes("data-checked")).toBe(kind);
		expect(said.text()).toContain(text);
	});

	test("an install that can't check shows no updates section", async () => {
		const { wrapper } = await mountApp("/settings", { version: "0.0.0-dev" });
		expect(wrapper.find("[data-update-check]").exists()).toBe(false);
	});
});

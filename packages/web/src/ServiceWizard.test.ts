import { afterEach, describe, expect, test } from "bun:test";
import { defineAuth } from "@ultrasonics/plugin-sdk";
import { mountApp, settle } from "../test/mount-app.ts";
import type { ConnectOutcome } from "./api-client.ts";
import { EXAMPLE_CLIENT_ID, type FakePlugin } from "./fake-api.ts";
import { catalogue, plex, spotify, tidal, youtube } from "./fake-catalogue.ts";

afterEach(() => {
	document.body.innerHTML = "";
});

type Wrapper = Awaited<ReturnType<typeof mountApp>>["wrapper"];

async function type(wrapper: Wrapper, name: string, value: string) {
	await wrapper.get(`input[name="${name}"]`).setValue(value);
}

async function click(wrapper: Wrapper, label: string) {
	const button = wrapper.findAll("button").find((candidate) => candidate.text() === label);
	if (!button) throw new Error(`no button "${label}"`);
	await button.trigger("click");
	await settle();
}

const statusOf = async (api: Awaited<ReturnType<typeof mountApp>>["api"], service: string) =>
	(await api.services.list()).find((entry) => entry.service === service)?.status.kind;

describe("the service-auth wizard", () => {
	describe("a token flow", () => {
		test("draws the declared fields and offers test and save", async () => {
			const { wrapper } = await mountApp("/services/plex");
			expect(wrapper.find('input[name="address"]').exists()).toBe(true);
			expect(wrapper.get('input[name="token"]').attributes("type")).toBe("password");
			expect(wrapper.find('form button[type="submit"]').exists()).toBe(true);
			expect(wrapper.find("[data-connect]").exists()).toBe(false);
		});

		test("shows a field issue under its field and stores nothing", async () => {
			const { wrapper, api } = await mountApp("/services/plex");
			await type(wrapper, "address", "http://plex:32400");
			await wrapper.get("form").trigger("submit");
			await settle();
			const token = wrapper.get('input[name="token"]').element.closest(".field");
			expect(token?.querySelector(".issue")?.textContent).toBeTruthy();
			expect(await statusOf(api, "plex")).toBe("not-connected");
		});

		test("shows a failed test above the form", async () => {
			const { wrapper, api } = await mountApp("/services/plex", {
				testFailures: { plex: "connection refused" },
			});
			await type(wrapper, "address", "http://plex:32400");
			await type(wrapper, "token", "secret");
			await wrapper.get("form").trigger("submit");
			await settle();
			expect(wrapper.get("[data-test-failure]").text()).toBe("connection refused");
			expect(wrapper.get('form button[type="submit"]').attributes("disabled")).toBeUndefined();
			expect(await statusOf(api, "plex")).toBe("not-connected");
		});

		test("connects when the fields validate and the test passes", async () => {
			const { wrapper, api } = await mountApp("/services/plex");
			await type(wrapper, "address", "http://plex:32400");
			await type(wrapper, "token", "secret");
			await wrapper.get("form").trigger("submit");
			await settle();
			expect(wrapper.get("[data-outcome]").attributes("data-outcome")).toBe("connected");
			expect(await statusOf(api, "plex")).toBe("connected");
		});
	});

	describe("an oauth2 flow", () => {
		test("asks an unregistered operator for a client, showing the redirect URI to copy", async () => {
			const { wrapper, api } = await mountApp("/services/spotify", {
				unregisteredClients: ["spotify"],
			});
			const step = wrapper.get('[data-requirement="client"]');
			const { redirectUri: uri } = await api.services.redirectUri("spotify");
			expect(step.get("[data-copy] code").text()).toBe(uri);
			await step.get("[data-copy] button").trigger("click");
			await settle();
			expect(await navigator.clipboard.readText()).toBe(uri);
			expect(step.find('input[name="clientId"]').exists()).toBe(true);
		});

		test("draws a client form's own warning above its client ID field", async () => {
			const { wrapper } = await mountApp("/services/tidal", {
				plugins: [...catalogue, tidal],
				unregisteredClients: ["tidal"],
			});
			const step = wrapper.get('[data-requirement="client"]');
			const warning = step.get('[role="note"]').element;
			const field = step.get('input[name="clientId"]').element;
			expect(
				warning.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING,
			).toBeTruthy();
		});

		test("moves on to connect once the client is saved", async () => {
			const { wrapper, api } = await mountApp("/services/spotify", {
				unregisteredClients: ["spotify"],
			});
			await wrapper.get('[data-requirement="client"] form').trigger("submit");
			await settle();
			expect(wrapper.get('[data-requirement="client"] .issue').text()).toBeTruthy();

			await type(wrapper, "clientId", EXAMPLE_CLIENT_ID);
			await wrapper.get('[data-requirement="client"] form').trigger("submit");
			await settle();
			expect(wrapper.find('[data-requirement="client"]').exists()).toBe(false);
			expect(wrapper.find("[data-connect]").exists()).toBe(true);
			expect(await api.services.requirements("spotify")).toEqual([{ kind: "connect" }]);
		});

		test("connects through begin and shows the outcome on the return", async () => {
			const { wrapper, api, router } = await mountApp("/services/spotify");
			await wrapper.get("[data-connect]").trigger("click");
			await settle();
			expect(router.currentRoute.value.path).toBe("/services/spotify");
			expect(wrapper.get("[data-outcome]").attributes("data-outcome")).toBe("connected");
			expect(await statusOf(api, "spotify")).toBe("connected");
		});

		test("shows the service's error when the return carries one", async () => {
			const { wrapper, api } = await mountApp("/services/spotify?error=access_denied");
			expect(wrapper.get("[data-outcome]").attributes("data-outcome")).toBe("failed");
			expect(wrapper.get("[data-outcome]").text()).toContain("access_denied");
			expect(await statusOf(api, "spotify")).toBe("not-connected");
		});

		describe("whose redirect URI is a loopback address the wizard isn't open on", () => {
			const landed = "http://127.0.0.1:5000/services/spotify";
			const mountPaste = () => mountApp("/services/spotify", { redirectUris: { spotify: landed } });

			async function paste(wrapper: Wrapper, address: string) {
				await wrapper.get('[data-paste] input[name="landed"]').setValue(address);
				await wrapper.get("[data-paste]").trigger("submit");
				await settle();
			}

			test("asks for the address the service sent the user to", async () => {
				const { wrapper } = await mountPaste();
				const step = wrapper.get('[data-requirement="connect"]');
				expect(step.find('[data-paste] input[name="landed"]').exists()).toBe(true);
				expect(step.text()).toContain(landed);
			});

			test("posts the pasted address's query to complete, and connects", async () => {
				const { wrapper, api } = await mountPaste();
				await paste(wrapper, `${landed}?code=fake-spotify&state=abc`);
				expect(wrapper.get("[data-outcome]").attributes("data-outcome")).toBe("connected");
				expect(await statusOf(api, "spotify")).toBe("connected");
			});

			test("says it is checking while complete tests the connection", async () => {
				const { wrapper, api } = await mountPaste();
				const answer = Promise.withResolvers<ConnectOutcome>();
				api.services.outcome = () => answer.promise;
				await paste(wrapper, `${landed}?code=fake-spotify&state=abc`);
				expect(wrapper.get("[data-outcome]").attributes("data-outcome")).toBe("checking");
				answer.resolve({ kind: "connected" });
				await settle();
				expect(wrapper.get("[data-outcome]").attributes("data-outcome")).toBe("connected");
			});

			test("shows the service's error carried by the pasted address", async () => {
				const { wrapper, api } = await mountPaste();
				await paste(wrapper, `${landed}?error=access_denied&state=abc`);
				expect(wrapper.get("[data-outcome]").text()).toContain("access_denied");
				expect(await statusOf(api, "spotify")).toBe("not-connected");
			});

			test("refuses an address that carries no outcome, without calling complete", async () => {
				const { wrapper, api } = await mountPaste();
				await paste(wrapper, "not an address");
				expect(wrapper.find("[data-paste] .issue").exists()).toBe(true);
				expect(wrapper.find("[data-outcome]").exists()).toBe(false);
				await paste(wrapper, landed);
				expect(wrapper.find("[data-paste] .issue").exists()).toBe(true);
				expect(await statusOf(api, "spotify")).toBe("not-connected");
			});
		});

		test("shows no paste box when the service returns to the wizard itself", async () => {
			const { wrapper } = await mountApp("/services/spotify");
			expect(wrapper.find("[data-paste]").exists()).toBe(false);
		});

		test("offers no redirect URI to register when the service needs none, and hides the secret", async () => {
			const { wrapper, api } = await mountApp("/services/youtube", {
				plugins: [...catalogue, youtube],
				unregisteredClients: ["youtube"],
			});
			expect((await api.services.redirectUri("youtube")).register).toBe(false);
			const step = wrapper.get('[data-requirement="client"]');
			expect(step.find("[data-copy]").exists()).toBe(false);
			expect(step.get('input[name="clientSecret"]').attributes("type")).toBe("password");
			// There is no app to replace yet.
			expect(wrapper.findAll("button").map((button) => button.text())).not.toContain(
				"use a different app",
			);
		});

		test("shows the client form again on 'use a different app', and saving replaces the client", async () => {
			const { wrapper, api } = await mountApp("/services/spotify");
			const saved: unknown[] = [];
			const registerClient = api.services.registerClient;
			api.services.registerClient = (service, input) => {
				saved.push(input);
				return registerClient(service, input);
			};
			const connectStep = () => wrapper.get('[data-requirement="connect"]');
			expect(connectStep().find("form").exists()).toBe(false);

			await click(wrapper, "use a different app");
			expect(connectStep().find("[data-copy]").exists()).toBe(true);
			const replacement = "fedcba9876543210fedcba9876543210";
			await type(wrapper, "clientId", replacement);
			await connectStep().get("form").trigger("submit");
			await settle();

			expect(saved).toEqual([{ clientId: replacement }]);
			expect(connectStep().find("form").exists()).toBe(false);
			expect(connectStep().find("[data-connect]").exists()).toBe(true);
		});
	});

	test("sends an unknown service back to settings", async () => {
		const { router } = await mountApp("/services/nowhere");
		expect(router.currentRoute.value.name).toBe("settings");
	});

	test("shows connect alone when the service asks for nothing", async () => {
		const asksNothing: FakePlugin = {
			...plex,
			auth: defineAuth({ service: "plex", flow: "none" }),
		};
		const { wrapper } = await mountApp("/services/plex", { plugins: [spotify, asksNothing] });
		expect(wrapper.find("form").exists()).toBe(false);
		expect(wrapper.findAll("[data-requirement]")).toHaveLength(0);
		await click(wrapper, "connect");
		expect(wrapper.get("[data-outcome]").attributes("data-outcome")).toBe("connected");
	});
});

import { afterEach, describe, expect, test } from "bun:test";
import {
	AuthChallenge,
	AuthRequirement,
	defineAuth,
	definePlugin,
	type JSONSchema,
} from "@ultrasonics/plugin-sdk";
import { officialPlugins } from "@ultrasonics/registry";
import { z } from "zod";
import { type FakeAccounts, startFakeAccounts } from "../../test/fake-accounts.ts";
import { registryOf } from "../../test/fixture-plugins.ts";
import { ConnectOutcome, IssuesBody } from "../api.ts";
import { clientForms, operatorSettings } from "../operator-settings.ts";
import { bodyOf, useTestApp } from "../test-support.ts";
import { createLocalAuthProvider } from "./local-auth-provider.ts";
import { PkceFlow, serviceEndpoints } from "./pkce-flow.ts";

const testApp = useTestApp();

let accounts: FakeAccounts | undefined;
afterEach(async () => {
	await accounts?.stop();
	accounts = undefined;
});

/** The scopes the Tidal plugin declares, which its client form must tell the operator to tick. */
const tidalAuth = (await officialPlugins.tidal.load()).default.auth;
const tidalScopes = tidalAuth && "scopes" in tidalAuth ? tidalAuth.scopes : [];

const tidalSpec = defineAuth({ service: "tidal", flow: "oauth2-pkce", scopes: tidalScopes });

/** A Tidal input with the real plugin's auth and no `test()`, so nothing here reaches Tidal. */
const tidal = definePlugin({
	description: "A test fixture",
	version: "1.0.0",
	mode: ["playlists"],
	name: "tidal",
	auth: tidalSpec,
	instanceSettings: { inputs: z.object({}) },
	run: { inputs: async () => ({ playlists: [] }) },
});

/** Tidal documents no client ID format, so this one is nothing like Spotify's 32 hex characters. */
const TIDAL_CLIENT_ID = "Tz9-fakeTidalClient_Id";

type ClientFormSchema = JSONSchema & { warning?: string };

async function tidalApp(pkce?: PkceFlow) {
	return testApp({ registry: registryOf(tidal), ...(pkce ? { pkce } : {}) });
}

test("every service with OAuth endpoints has a client form", () => {
	for (const service of Object.keys(serviceEndpoints)) {
		expect({ service, form: service in clientForms }).toEqual({ service, form: true });
	}
});

describe("tidal", () => {
	test("asks for a client, then connect, until a client ID is registered", async () => {
		const { call } = await tidalApp();
		const requirements = async () =>
			AuthRequirement.array().parse(
				await (await call("GET", "/api/services/tidal/requirements")).json(),
			);
		expect(await requirements()).toEqual([
			{ kind: "client", service: "tidal" },
			{ kind: "connect" },
		]);
		const saved = await call("PUT", "/api/services/tidal/client", { clientId: TIDAL_CLIENT_ID });
		expect(saved.status).toBe(204);
		expect(await requirements()).toEqual([{ kind: "connect" }]);
	});

	test("the client form shows the terms notice and the scopes to tick, and has no secret", async () => {
		const { call } = await tidalApp();
		const form = (await (
			await call("GET", "/api/services/tidal/client-form")
		).json()) as ClientFormSchema;
		expect(Object.keys(form.properties ?? {})).toEqual(["clientId"]);
		expect(form.required).toEqual(["clientId"]);
		expect(form.warning).toContain(
			"developer.tidal.com/documentation/guidelines/guidelines-developer-guidelines",
		);
		expect(tidalScopes.length).toBeGreaterThan(0);
		for (const scope of tidalScopes) expect(form.description).toContain(scope);
		expect(JSON.stringify(form.properties)).not.toMatch(/secret/i);
	});

	test("a client ID is any 1 to 128 characters without whitespace, stored as given", async () => {
		const { call, raw } = await tidalApp();
		for (const clientId of ["", "  ", "two words", "a".repeat(129)]) {
			const refused = await call("PUT", "/api/services/tidal/client", { clientId });
			expect({
				clientId,
				paths: (await bodyOf(refused, IssuesBody)).issues.map((i) => i.path),
			}).toEqual({ clientId, paths: [["clientId"]] });
		}
		const longest = "b".repeat(128);
		expect((await call("PUT", "/api/services/tidal/client", { clientId: longest })).status).toBe(
			204,
		);
		const saved = await call("PUT", "/api/services/tidal/client", {
			clientId: ` ${TIDAL_CLIENT_ID} `,
		});
		expect(saved.status).toBe(204);
		const stored = raw(
			(sqlite) =>
				sqlite
					.query("SELECT value FROM instance_settings WHERE key = 'oauth-client:tidal'")
					.get() as { value: string },
		);
		expect(JSON.parse(stored.value)).toEqual({ clientId: TIDAL_CLIENT_ID });
	});

	test("begin sends the browser to Tidal's login with the declared scopes and an S256 challenge", async () => {
		const { call } = await tidalApp();
		await call("PUT", "/api/services/tidal/client", { clientId: TIDAL_CLIENT_ID });
		const { authoriseUrl } = await bodyOf(
			await call("POST", "/api/services/tidal/begin", {}),
			AuthChallenge,
		);
		const url = new URL(authoriseUrl);
		expect(`${url.origin}${url.pathname}`).toBe("https://login.tidal.com/authorize");
		const q = url.searchParams;
		expect(q.get("client_id")).toBe(TIDAL_CLIENT_ID);
		expect(q.get("scope")?.split(" ")).toEqual([
			"playlists.read",
			"playlists.write",
			"collection.read",
			"search.read",
			"user.read",
		]);
		expect(q.get("code_challenge_method")).toBe("S256");
		expect(q.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(q.get("redirect_uri")).toBe("http://127.0.0.1/services/tidal");
	});

	test("a connect stores a tidal grant, and a refresh renews it", async () => {
		accounts = startFakeAccounts();
		const fake = accounts;
		const clock = { now: Date.UTC(2026, 11, 6) };
		const pkce = new PkceFlow({ endpoints: fake.endpoints, now: () => clock.now });
		const { call, db, mine } = await tidalApp(pkce);
		await call("PUT", "/api/services/tidal/client", { clientId: TIDAL_CLIENT_ID });
		const { authoriseUrl } = await bodyOf(
			await call("POST", "/api/services/tidal/begin", {}),
			AuthChallenge,
		);
		const returned = await fake.consent(authoriseUrl);
		expect(
			await bodyOf(await call("POST", "/api/services/tidal/complete", returned), ConnectOutcome),
		).toEqual({ kind: "connected" });
		expect(fake.tokenRequests[0]?.get("client_secret")).toBeNull();
		const store = db.storeFor(mine);
		expect((await store.credentials.get("tidal"))?.document as unknown).toEqual({
			accessToken: fake.issued[0],
			refreshToken: fake.issued[1],
			scope: tidalScopes.join(" "),
			clientId: TIDAL_CLIENT_ID,
		});

		clock.now += 3600 * 1000;
		const provider = await createLocalAuthProvider({
			accountId: mine,
			db,
			operator: operatorSettings(db),
			services: ["tidal"],
			pkce,
		});
		expect(await provider.resolve(tidalSpec)).toEqual({ accessToken: fake.issued[2] });
		expect(fake.tokenRequests.at(-1)?.get("grant_type")).toBe("refresh_token");
		expect((await store.credentials.get("tidal"))?.document).toMatchObject({
			accessToken: fake.issued[2],
			refreshToken: fake.issued[3],
		});
	});
});

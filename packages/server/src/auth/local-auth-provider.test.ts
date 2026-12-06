import { afterEach, describe, expect, test } from "bun:test";
import { CredentialKeyMismatchError } from "@ultrasonics/db";
import {
	AuthChallenge,
	AuthRequirement,
	type AuthSpec,
	defineAuth,
	definePlugin,
	isAuthFailure,
	type JSONSchema,
	type TestResult,
} from "@ultrasonics/plugin-sdk";
import { officialPlugins } from "@ultrasonics/registry";
import { z } from "zod";
import { type FakeAccounts, startFakeAccounts } from "../../test/fake-accounts.ts";
import { registryOf } from "../../test/fixture-plugins.ts";
import { ConnectOutcome, ErrorBody, IssuesBody, RedirectUri } from "../api.ts";
import { clientForms, operatorSettings } from "../operator-settings.ts";
import { bodyOf, useTestApp } from "../test-support.ts";
import { createLocalAuthProvider } from "./local-auth-provider.ts";
import { PkceFlow, serviceEndpoints, UNRECOGNISED_CLIENT_MESSAGE } from "./pkce-flow.ts";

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
		expect(
			await bodyOf(await call("GET", "/api/services/tidal/redirect-uri"), RedirectUri),
		).toEqual({ redirectUri: "http://127.0.0.1/services/tidal", register: true });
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

describe("youtube, on the oauth2 flow", () => {
	const SCOPE = "https://www.googleapis.com/auth/youtube";
	const youtubeSpec = defineAuth({ service: "youtube", flow: "oauth2", scopes: [SCOPE] });
	const CLIENT = {
		clientId: "1234567890-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com",
		clientSecret: "fake-youtube-client-secret-0123456789",
	};

	/** A YouTube input whose `test()` asks the fake's `/me` with the token it was handed. */
	const youtube = (apiBase = "http://127.0.0.1:1", auth: AuthSpec = youtubeSpec) =>
		definePlugin({
			description: "A test fixture",
			version: "1.0.0",
			mode: ["playlists"],
			name: "youtube",
			auth,
			instanceSettings: { inputs: z.object({}) },
			run: { inputs: async () => ({ playlists: [] }) },
			async test(ctx): Promise<TestResult> {
				const { accessToken } = await ctx.auth.get();
				const me = await fetch(`${apiBase}/me`, {
					headers: { Authorization: `Bearer ${accessToken}` },
				});
				return me.ok
					? { ok: true }
					: { ok: false, code: "invalid-credentials", message: `Google answered ${me.status}` };
			},
		});

	/** The app against the fake Google, which wants `CLIENT`'s secret on every token request. */
	async function connecting(auth: AuthSpec = youtubeSpec) {
		accounts = startFakeAccounts();
		const fake = accounts;
		fake.clientSecret = CLIENT.clientSecret;
		const clock = { now: Date.UTC(2026, 11, 6) };
		const pkce = new PkceFlow({ endpoints: fake.endpoints, now: () => clock.now });
		const app = await testApp({ registry: registryOf(youtube(fake.apiBase, auth)), pkce });
		const responses: string[] = [];
		const call: typeof app.call = async (...args) => {
			const response = await app.call(...args);
			responses.push(await response.clone().text());
			return response;
		};
		return {
			...app,
			call,
			fake,
			clock,
			/** Every response body the routes sent, so a test can look for what mustn't be there. */
			responses,
			provider: () =>
				createLocalAuthProvider({
					accountId: app.mine,
					db: app.db,
					operator: operatorSettings(app.db),
					services: ["youtube"],
					pkce,
				}),
			async connect() {
				await call("PUT", "/api/services/youtube/client", CLIENT);
				const { authoriseUrl } = await bodyOf(
					await call("POST", "/api/services/youtube/begin", {}),
					AuthChallenge,
				);
				const returned = await fake.consent(authoriseUrl);
				return bodyOf(
					await call("POST", "/api/services/youtube/complete", returned),
					ConnectOutcome,
				);
			},
			stored: async (): Promise<unknown> =>
				(await app.db.storeFor(app.mine).credentials.get("youtube"))?.document,
		};
	}

	const youtubeApp = (options: { trustedProxies?: string[] } = {}) =>
		testApp({ registry: registryOf(youtube()), ...options });

	test("authorises and issues tokens at Google, on the loopback redirect rule", () => {
		expect(serviceEndpoints.youtube).toEqual({
			authoriseUrl: "https://accounts.google.com/o/oauth2/v2/auth",
			tokenUrl: "https://oauth2.googleapis.com/token",
			redirect: "loopback",
		});
	});

	test("asks for a client, then connect, until a client is registered", async () => {
		const { call } = await youtubeApp();
		const requirements = async () =>
			AuthRequirement.array().parse(
				await (await call("GET", "/api/services/youtube/requirements")).json(),
			);
		expect(await requirements()).toEqual([
			{ kind: "client", service: "youtube" },
			{ kind: "connect" },
		]);
		expect((await call("PUT", "/api/services/youtube/client", CLIENT)).status).toBe(204);
		expect(await requirements()).toEqual([{ kind: "connect" }]);
	});

	test("the client form asks for a Google client ID and a secret client secret", async () => {
		const { call } = await youtubeApp();
		const form = (await (
			await call("GET", "/api/services/youtube/client-form")
		).json()) as ClientFormSchema;
		expect(Object.keys(form.properties ?? {})).toEqual(["clientId", "clientSecret"]);
		expect(form.required).toEqual(["clientId", "clientSecret"]);
		expect(form.properties?.clientSecret).toMatchObject({ secret: true });
		expect(form.properties?.clientId).not.toHaveProperty("secret");
		expect(form.properties?.clientId).toMatchObject({
			description: expect.stringContaining("Desktop app"),
		});

		for (const [input, path] of [
			[{ ...CLIENT, clientSecret: "  " }, "clientSecret"],
			[{ clientId: CLIENT.clientId }, "clientSecret"],
			[{ ...CLIENT, clientId: "1234567890-abc.example.com" }, "clientId"],
		] as const) {
			const refused = await call("PUT", "/api/services/youtube/client", input);
			expect({
				path,
				paths: (await bodyOf(refused, IssuesBody)).issues.map((i) => i.path),
			}).toEqual({ path, paths: [[path]] });
		}
	});

	test("a saved client is sealed in its row and reads back whole", async () => {
		const { call, raw, db } = await youtubeApp();
		await call("PUT", "/api/services/youtube/client", {
			clientId: ` ${CLIENT.clientId} `,
			clientSecret: ` ${CLIENT.clientSecret} `,
		});
		const stored = raw(
			(sqlite) =>
				sqlite
					.query("SELECT value FROM instance_settings WHERE key = 'oauth-client:youtube'")
					.get() as { value: string },
		);
		expect(stored.value).not.toContain(CLIENT.clientSecret);
		expect(Object.keys(JSON.parse(stored.value)).sort()).toEqual(["keyVersion", "sealed"]);
		expect(await operatorSettings(db).client("youtube")).toEqual(CLIENT);
	});

	test("a client stored unsealed is not used", async () => {
		const { call, raw } = await youtubeApp();
		raw((sqlite) =>
			sqlite
				.query("INSERT INTO instance_settings (key, value) VALUES ('oauth-client:youtube', ?)")
				.run(JSON.stringify(CLIENT)),
		);
		const requirements = AuthRequirement.array().parse(
			await (await call("GET", "/api/services/youtube/requirements")).json(),
		);
		expect(requirements).toContainEqual({ kind: "client", service: "youtube" });
	});

	test("a client sealed under another ENCRYPTION_KEY gives an error naming the key", async () => {
		const { call, raw, logger } = await youtubeApp();
		await call("PUT", "/api/services/youtube/client", CLIENT);
		// Sealed bytes this key didn't write, as a changed key leaves them.
		raw((sqlite) =>
			sqlite
				.query("UPDATE instance_settings SET value = ? WHERE key = 'oauth-client:youtube'")
				.run(JSON.stringify({ keyVersion: 1, sealed: Buffer.alloc(64, 7).toString("base64") })),
		);
		const { message } = new CredentialKeyMismatchError("oauth-client:youtube");
		const response = await call("GET", "/api/services");
		expect(response.status).toBe(500);
		expect(await bodyOf(response, ErrorBody)).toEqual({ message });
		expect(logger.lines).toContain(`error: ${message}`);
	});

	describe("the redirect URI", () => {
		const cases = [
			["127.0.0.1:5050", "http://127.0.0.1:5050/services/youtube"],
			["[::1]:5050", "http://[::1]:5050/services/youtube"],
			["192.168.1.50:5000", "http://127.0.0.1:5000/services/youtube"],
		] as const;
		for (const [host, expected] of cases) {
			test(`is ${expected}, unregistered, for a wizard at http://${host}`, async () => {
				const { call } = await youtubeApp();
				const response = await call("GET", "/api/services/youtube/redirect-uri", undefined, {
					Host: host,
				});
				expect(await bodyOf(response, RedirectUri)).toEqual({
					redirectUri: expected,
					register: false,
				});
			});
		}

		test("is loopback for an HTTPS origin, on its port, and begin uses it", async () => {
			const { call } = await youtubeApp({ trustedProxies: ["172.18.0.0/16"] });
			const behindProxy = (forwardedHost: string) => ({
				"x-test-client-address": "172.18.0.2",
				Host: "ultrasonics:5000",
				"X-Forwarded-Proto": "https",
				"X-Forwarded-Host": forwardedHost,
			});
			const uriAt = async (forwardedHost: string) =>
				bodyOf(
					await call(
						"GET",
						"/api/services/youtube/redirect-uri",
						undefined,
						behindProxy(forwardedHost),
					),
					RedirectUri,
				);
			expect(await uriAt("music.example.com:8443")).toEqual({
				redirectUri: "http://127.0.0.1:8443/services/youtube",
				register: false,
			});
			const headers = behindProxy("music.example.com");
			const uri = await uriAt("music.example.com");
			expect(uri.redirectUri).toBe("http://127.0.0.1/services/youtube");
			await call("PUT", "/api/services/youtube/client", CLIENT, headers);
			const { authoriseUrl } = await bodyOf(
				await call("POST", "/api/services/youtube/begin", {}, headers),
				AuthChallenge,
			);
			const url = new URL(authoriseUrl);
			expect(`${url.origin}${url.pathname}`).toBe("https://accounts.google.com/o/oauth2/v2/auth");
			expect(url.searchParams.get("redirect_uri")).toBe(uri.redirectUri);
		});
	});

	test("begin sends an S256 challenge and the declared scope, and no secret", async () => {
		const h = await connecting();
		await h.call("PUT", "/api/services/youtube/client", CLIENT);
		const { authoriseUrl } = await bodyOf(
			await h.call("POST", "/api/services/youtube/begin", {}),
			AuthChallenge,
		);
		const q = new URL(authoriseUrl).searchParams;
		expect(q.get("client_id")).toBe(CLIENT.clientId);
		expect(q.get("scope")).toBe(SCOPE);
		expect(q.get("code_challenge_method")).toBe("S256");
		expect(q.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect([...q.keys()].sort()).toEqual(
			[
				"client_id",
				"code_challenge",
				"code_challenge_method",
				"redirect_uri",
				"response_type",
				"scope",
				"state",
			].sort(),
		);
		expect(authoriseUrl).not.toContain(CLIENT.clientSecret);
	});

	test("the exchange and each refresh send the secret beside the verifier; the grant never holds it", async () => {
		const h = await connecting();
		expect(await h.connect()).toEqual({ kind: "connected" });
		const exchange = h.fake.tokenRequests[0];
		expect(exchange?.get("grant_type")).toBe("authorization_code");
		expect(exchange?.get("client_secret")).toBe(CLIENT.clientSecret);
		expect(exchange?.get("code_verifier")).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
		const connected = { accessToken: h.fake.issued[0], refreshToken: h.fake.issued[1] };
		expect(await h.stored()).toEqual({ ...connected, scope: SCOPE, clientId: CLIENT.clientId });

		// Google's refresh answer carries no new refresh token.
		h.fake.refreshAnswers.push("keep");
		h.clock.now += 3600 * 1000;
		expect(await (await h.provider()).resolve(youtubeSpec)).toEqual({
			accessToken: h.fake.issued[2],
		});
		const refresh = h.fake.tokenRequests.at(-1);
		expect(refresh?.get("grant_type")).toBe("refresh_token");
		expect(refresh?.get("client_secret")).toBe(CLIENT.clientSecret);
		expect(await h.stored()).toEqual({
			accessToken: h.fake.issued[2],
			refreshToken: connected.refreshToken,
			scope: SCOPE,
			clientId: CLIENT.clientId,
		});
	});

	test("invalid_client on complete names the client ID and secret", async () => {
		const h = await connecting();
		h.fake.clientSecret = "the-secret-the-fake-expects";
		expect(await h.connect()).toEqual({ kind: "failed", message: UNRECOGNISED_CLIENT_MESSAGE });
		expect(await h.stored()).toBeUndefined();
	});

	test("an oauth2-pkce spec sends no secret, though its client has one", async () => {
		const h = await connecting(
			defineAuth({ service: "youtube", flow: "oauth2-pkce", scopes: [SCOPE] }),
		);
		h.fake.clientSecret = undefined;
		expect(await h.connect()).toEqual({ kind: "connected" });
		expect(h.fake.tokenRequests[0]?.get("client_secret")).toBeNull();
	});

	test("invalid_grant on refresh marks the grant failed and resolves to reconnect", async () => {
		const h = await connecting();
		await h.connect();
		h.fake.refreshAnswers.push("invalid_grant");
		h.clock.now += 3600 * 1000;
		const failure = await (await h.provider()).resolve(youtubeSpec).catch((reason) => reason);
		expect(isAuthFailure(failure) && failure.code).toBe("reconnect");
		expect(await h.stored()).toHaveProperty("failed");
	});

	test("a grant made for reading alone resolves to reconnect, naming the permission it lacks", async () => {
		const readOnly = "https://www.googleapis.com/auth/youtube.readonly";
		const h = await connecting(
			defineAuth({ service: "youtube", flow: "oauth2", scopes: [readOnly] }),
		);
		await h.connect();
		const failure = await (await h.provider()).resolve(youtubeSpec).catch((reason) => reason);
		expect(failure).toMatchObject({
			code: "reconnect",
			message:
				"ultrasonics now needs permission to change your playlists on youtube; connect again",
		});
	});

	test("a connect whose test fails stores nothing", async () => {
		const h = await connecting();
		h.fake.me = "unlisted";
		expect(await h.connect()).toEqual({ kind: "failed", message: "Google answered 403" });
		expect(await h.stored()).toBeUndefined();
	});

	test("the client secret reaches Google's token endpoint and nothing else", async () => {
		const h = await connecting();
		await h.connect();
		h.fake.refreshAnswers.push("invalid_client", "server-error", "invalid_grant");
		h.clock.now += 3600 * 1000;
		const errors: unknown[] = [];
		for (let i = 0; i < 3; i += 1) {
			errors.push(await (await h.provider()).resolve(youtubeSpec).catch((reason) => reason));
		}
		for (const path of [
			"",
			"/youtube/requirements",
			"/youtube/redirect-uri",
			"/youtube/client-form",
		]) {
			await h.call("GET", `/api/services${path}`);
		}
		await h.call("PUT", "/api/services/youtube/client", { ...CLIENT, clientId: "not-google" });

		const secrets = [
			CLIENT.clientSecret,
			...h.fake.issued,
			...h.fake.tokenRequests.flatMap((form) =>
				[form.get("code"), form.get("code_verifier")].filter((value) => value !== null),
			),
		];
		const seen = [
			...h.responses,
			...h.logger.lines,
			...errors.map((error) => (error instanceof Error ? error.message : JSON.stringify(error))),
		].join("\n");
		expect(errors.length).toBe(3);
		for (const secret of secrets) expect(seen).not.toContain(secret);

		const carrying = h.fake.requests.filter((request) => request.includes(CLIENT.clientSecret));
		expect(carrying.length).toBeGreaterThanOrEqual(2);
		const tokenUrl = h.fake.endpoints.youtube?.tokenUrl;
		for (const request of carrying) expect(request.split("\n")[0]).toBe(`POST ${tokenUrl}`);
	});
});

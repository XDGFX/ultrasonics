import { describe, expect, spyOn, test } from "bun:test";
import type { LogEntry } from "@ultrasonics/plugin-sdk";
import {
	expectedToken,
	type Flavour,
	failed,
	fakeApiKey,
	fakePassword,
	fakeUsername,
	ok,
	on,
	parametersOf,
	type RecordedRequest,
	signedIn,
	unreachableUrl,
} from "../test/fake-subsonic.ts";
import {
	fakeServers,
	type Grant,
	logged,
	passwordGrant,
	readInputs,
	testConnection,
} from "../test/run-plugin.ts";
import subsonic from "./index.ts";
import { maxResponseBytes } from "./subsonic-client.ts";

const serve = fakeServers();

function keyGrant(serverUrl: string): Grant {
	return { serverUrl, secret: fakeApiKey };
}

const endpoints = (requests: RecordedRequest[]) => requests.map((request) => request.endpoint);

/** The names of the sign-in parameters among `parameters`. */
function signInNames(parameters: URLSearchParams): string[] {
	return ["u", "p", "t", "s", "apiKey"].filter((name) => parameters.has(name));
}

describe("signing in", () => {
	test("the fake checks a token by the API's documented example", () => {
		expect(expectedToken("sesame", "c19b2d")).toBe("26719a1196d2a940705a59634eb18eab");
	});

	test.each<Flavour>(["navidrome", "gonic", "legacy"])(
		"a username signs in to %s with u, t and a fresh 16-character salt on every request",
		async (flavour) => {
			const server = serve({ flavour });

			const { songs } = await readInputs({ source: "all" }, passwordGrant(server.url));

			expect(songs.playlists.length).toBeGreaterThan(0);
			const requests = signedIn(server.requests);
			expect(requests.length).toBeGreaterThan(2);
			for (const request of requests) {
				const parameters = parametersOf(request);
				expect(signInNames(parameters)).toEqual(["u", "t", "s"]);
				expect(parameters.get("u")).toBe(fakeUsername);
				expect(parameters.get("s")).toMatch(/^[0-9a-f]{16}$/);
			}
			const salts = requests.map((request) => parametersOf(request).get("s"));
			expect(new Set(salts).size).toBe(salts.length);
		},
	);

	test("a username is trimmed before it is sent", async () => {
		const server = serve();

		const result = await testConnection({
			...passwordGrant(server.url),
			username: `  ${fakeUsername} `,
		});

		expect(result).toEqual({ ok: true });
	});

	test("an API key is sent alone, with no u, on a server that lists apiKeyAuthentication", async () => {
		const server = serve();

		const { songs } = await readInputs({ source: "all" }, keyGrant(server.url));

		expect(songs.playlists.length).toBeGreaterThan(0);
		const requests = signedIn(server.requests);
		expect(requests.length).toBeGreaterThan(2);
		for (const request of requests) {
			expect(signInNames(parametersOf(request))).toEqual(["apiKey"]);
			expect(parametersOf(request).get("apiKey")).toBe(fakeApiKey);
		}
	});

	test.each<[Flavour, string | undefined]>([
		["gonic", undefined],
		["legacy", undefined],
		["gonic", "   "],
	])(
		"no username on %s, which lists no API keys, is misconfigured before any sign-in (username %p)",
		async (flavour, username) => {
			const server = serve({ flavour });

			const result = await testConnection({ serverUrl: server.url, username, secret: fakeApiKey });

			expect(result).toMatchObject({ ok: false, code: "misconfigured" });
			expect(endpoints(server.requests)).toEqual(["getOpenSubsonicExtensions"]);
		},
	);

	test.each([
		["a Subsonic error", () => failed(0)],
		["a demand for credentials", () => failed(40)],
		["a refusal of the sign-in method", () => failed(42)],
		["an HTTP error", () => new Response(null, { status: 500 })],
		["a page that isn't a Subsonic response", () => new Response("<html>hello</html>")],
	])("a probe answered with %s means the server has no extensions", async (_, answer) => {
		const server = serve({ routes: [on("getOpenSubsonicExtensions", answer)] });

		const withPassword = await testConnection(passwordGrant(server.url));
		const withKey = await testConnection(keyGrant(server.url));

		expect(withPassword).toEqual({ ok: true });
		expect(withKey).toMatchObject({ ok: false, code: "misconfigured" });
		// No `formPost` was learnt, so the one sign-in went in a `GET`; the key was never sent.
		expect(signedIn(server.requests).map((request) => [request.method, request.endpoint])).toEqual([
			["GET", "ping"],
		]);
	});
});

describe("requests", () => {
	test.each<Flavour>(["navidrome", "legacy"])(
		"every request to %s goes to rest/<endpoint>.view with v, c, f and the ultrasonics user agent",
		async (flavour) => {
			const server = serve({ flavour });

			await readInputs({ source: "all" }, passwordGrant(server.url));

			expect(new Set(endpoints(server.requests))).toEqual(
				new Set(["getOpenSubsonicExtensions", "ping", "getPlaylists", "getPlaylist"]),
			);
			for (const request of server.requests) {
				expect(request.path).toBe(`/rest/${request.endpoint}.view`);
				const parameters = parametersOf(request);
				expect(parameters.get("v")).toBe("1.16.1");
				expect(parameters.get("c")).toBe("ultrasonics");
				expect(parameters.get("f")).toBe("json");
				expect(request.headers.get("User-Agent")).toBe(`ultrasonics/${subsonic.version}`);
			}
		},
	);

	test.each(["", "/", "/?u=someone&p=pasted-password#top"])(
		"a path in the server URL is kept, and a query or fragment dropped (%p)",
		async (suffix) => {
			const server = serve({ basePath: "/proxied/music" });
			const serverUrl = `${server.url.replace(/\/$/, "")}${suffix}`;

			const { songs } = await readInputs(
				{ source: "all" },
				{ ...passwordGrant(server.url), serverUrl },
			);

			expect(songs.playlists.length).toBeGreaterThan(0);
			for (const request of server.requests) {
				expect(request.path).toBe(`/proxied/music/rest/${request.endpoint}.view`);
				expect(parametersOf(request).has("p")).toBe(false);
			}
		},
	);

	test.each<[Flavour, Grant]>([
		["navidrome", {}],
		["navidrome", { username: undefined, secret: fakeApiKey }],
		["gonic", {}],
	])(
		"on %s, which lists formPost, every signed-in request is a form POST and no URL carries a credential (%p)",
		async (flavour, grant) => {
			const server = serve({ flavour });

			await readInputs({ source: "all" }, { ...passwordGrant(server.url), ...grant });

			expect(server.requests.length).toBeGreaterThan(3);
			for (const request of signedIn(server.requests)) {
				expect(request.method).toBe("POST");
				expect(request.url).toBe(request.path);
				expect(request.form.get("f")).toBe("json");
			}
			for (const request of server.requests) {
				expect(signInNames(request.query)).toEqual([]);
			}
		},
	);

	test("on a server without formPost, every request is a GET", async () => {
		const server = serve({ flavour: "legacy" });

		await readInputs({ source: "all" }, passwordGrant(server.url));

		expect(server.requests.length).toBeGreaterThan(3);
		expect(new Set(server.requests.map((request) => request.method))).toEqual(new Set(["GET"]));
	});

	test("connecting logs what the server says it is, at debug", async () => {
		const server = serve();
		const logs: LogEntry[] = [];

		await testConnection(passwordGrant(server.url), logs);

		expect(logged(logs, "debug")).toEqual([expect.stringMatching(/navidrome.*0\.65\.0/)]);
	});

	test("what the server says it is can't fill the log", async () => {
		const long = "x".repeat(100_000);
		const server = serve({
			routes: [on("ping", () => ok({ type: long, serverVersion: long }))],
		});
		const logs: LogEntry[] = [];

		await testConnection(passwordGrant(server.url), logs);

		expect(logs).toHaveLength(1);
		expect(logs[0]?.message.length).toBeLessThan(500);
	});
});

describe("failures", () => {
	/** What a run with `grant` throws. */
	async function failure(grant: Grant, logs: LogEntry[] = []): Promise<Error> {
		const thrown = await readInputs({ source: "all" }, grant, logs).catch(
			(error: unknown) => error,
		);
		if (!(thrown instanceof Error)) throw new Error("the run did not throw");
		return thrown;
	}

	test.each<[string, Flavour, Grant]>([
		["a wrong password (error 40)", "navidrome", { username: fakeUsername, secret: "wrong" }],
		["a wrong password (error 40)", "legacy", { username: fakeUsername, secret: "wrong" }],
		["a wrong API key (error 44)", "navidrome", { secret: "nds_wrong" }],
	])(
		"%s on %s is invalid-credentials after exactly one signed-in request",
		async (_, flavour, grant) => {
			const server = serve({ flavour });

			const error = await failure({ serverUrl: server.url, ...grant });

			expect(error).toMatchObject({ name: "SubsonicError", code: "invalid-credentials" });
			expect(endpoints(server.requests)).toEqual(["getOpenSubsonicExtensions", "ping"]);
		},
	);

	test.each([41, 42, 43])("error %d is misconfigured, with no second sign-in", async (code) => {
		const server = serve({ routes: [on("ping", () => failed(code))] });

		const error = await failure(passwordGrant(server.url));

		expect(error).toMatchObject({ code: "misconfigured", subsonicCode: code });
		expect(endpoints(signedIn(server.requests))).toEqual(["ping"]);
	});

	test("any other Subsonic error is a service-error that keeps its code and names the endpoint", async () => {
		const marker = "the-servers-own-words";
		const server = serve({ routes: [on("getPlaylists", () => failed(50, marker))] });

		const error = await failure(passwordGrant(server.url));

		expect(error).toMatchObject({ code: "service-error", subsonicCode: 50 });
		expect(error.message).toContain(new URL(server.url).origin);
		expect(error.message).toContain("getPlaylists");
		expect(error.message).toContain("50");
		expect(error.message).not.toContain(marker);
	});

	test("any other HTTP status is a service-error naming the status", async () => {
		const server = serve({ routes: [on("ping", () => new Response("down", { status: 503 }))] });

		const error = await failure(passwordGrant(server.url));

		expect(error).toMatchObject({ code: "service-error", status: 503 });
		expect(error.message).toContain("ping");
		expect(error.message).toContain("503");
	});

	describe("a redirect is refused, so the credentials never reach the host it points at", () => {
		test.each([
			["getOpenSubsonicExtensions", 301],
			["ping", 302],
			["getPlaylists", 307],
		])(
			"a redirect of %s (%d) is misconfigured, naming the server and nothing the redirect said",
			async (endpoint, status) => {
				const elsewhere = serve();
				const location = `${elsewhere.url}login?rd=secret-query`;
				const redirect = () => new Response(null, { status, headers: { Location: location } });
				const server = serve({ routes: [on(endpoint, redirect)] });

				const error = await failure(passwordGrant(server.url));

				expect(elsewhere.requests).toEqual([]);
				expect(error).toMatchObject({ code: "misconfigured" });
				expect(error.message).toContain(new URL(server.url).origin);
				expect(error.message).not.toContain(new URL(elsewhere.url).origin);
				expect(error.message).not.toContain("secret-query");
			},
		);
	});

	describe("whatever answers at the server URL, a response can't fill memory or be read back", () => {
		/** A body that never ends: a server that streams until the request gives up. */
		function endless(): Response {
			const chunk = new Uint8Array(1024 * 1024).fill(0x20);
			return new Response(
				new ReadableStream({
					pull(controller) {
						controller.enqueue(chunk);
					},
				}),
				{ headers: { "Content-Type": "application/json" } },
			);
		}

		test("a body longer than the cap is a service-error, without reading the rest", async () => {
			const server = serve({ routes: [on("ping", endless)] });

			const error = await failure(passwordGrant(server.url));

			expect(error).toMatchObject({ code: "service-error" });
			expect(error.message).toContain(`${maxResponseBytes / 1024 / 1024} MiB`);
		});

		test("a body cut off partway is unreachable, like a request that got no answer", async () => {
			// A raw socket, since `Bun.serve` ends a failed stream cleanly: it promises a body it never sends.
			const dropping = Bun.listen({
				hostname: "127.0.0.1",
				port: 0,
				socket: {
					data(socket) {
						socket.write('HTTP/1.1 200 OK\r\nContent-Length: 1000\r\n\r\n{"subsonic-response":');
						socket.end();
					},
				},
			});
			try {
				const error = await failure(passwordGrant(`http://127.0.0.1:${dropping.port}/`));

				expect(error).toMatchObject({ name: "SubsonicError", code: "unreachable" });
			} finally {
				dropping.stop(true);
			}
		});

		test("an answer that isn't a Subsonic response reads the same whatever it held, and echoes none of it", async () => {
			const marker = "internal-service-banner";
			const answers = [
				() => new Response(`<html>${marker}</html>`, { headers: { "Content-Type": "text/html" } }),
				() => Response.json({ [marker]: marker }),
				() => Response.json({ "subsonic-response": { status: marker } }),
				() => ok({ playlists: { playlist: [{ id: marker }] } }),
			];
			const messages: string[] = [];
			for (const answer of answers) {
				const server = serve({ routes: [on("getPlaylists", answer)] });
				const error = await failure(passwordGrant(server.url));
				expect(error).toMatchObject({ code: "service-error" });
				messages.push(error.message.replace(new URL(server.url).origin, "<origin>"));
			}

			expect(new Set(messages).size).toBe(1);
			expect(messages[0]).toContain("getPlaylists");
			expect(messages[0]).not.toContain(marker);
		});
	});

	test("a server nothing answers at is unreachable, naming the origin and the endpoint", async () => {
		const serverUrl = await unreachableUrl();

		const error = await failure(passwordGrant(serverUrl));

		expect(error).toMatchObject({ code: "unreachable" });
		expect(error.message).toContain(new URL(serverUrl).origin);
		expect(error.message).toContain("getOpenSubsonicExtensions");
	});

	test.each(["http://nas:port", "http://music.example.net:99999"])(
		"a server URL that is no address (%s) is misconfigured, not a crash",
		async (serverUrl) => {
			const error = await failure(passwordGrant(serverUrl));

			expect(error).toMatchObject({ name: "SubsonicError", code: "misconfigured" });
		},
	);

	test("a failure message from the runtime that quotes the request loses its query and credentials", async () => {
		const server = serve({ flavour: "legacy" });
		const quoted: URL[] = [];
		const realFetch = globalThis.fetch;
		// A runtime that names the URL and the secret it was given when a signed-in request fails.
		const stub = spyOn(globalThis, "fetch").mockImplementation(((input, init) => {
			const url = new URL(String(input));
			if (!url.pathname.endsWith("/ping.view")) return realFetch(input, init);
			quoted.push(url);
			return Promise.reject(new Error(`Could not connect to ${url.href} as "${fakePassword}"`));
		}) as typeof fetch);
		try {
			const error = await failure(passwordGrant(server.url));

			expect(error).toMatchObject({ code: "unreachable" });
			const [url] = quoted;
			const secrets = [fakePassword, url?.searchParams.get("t"), url?.searchParams.get("s")];
			expect(secrets.map((secret) => typeof secret)).toEqual(["string", "string", "string"]);
			for (const secret of secrets) expect(error.message).not.toContain(secret ?? "");
			expect(error.message).not.toContain("?");
			expect(error.message).toContain("Could not connect to");
		} finally {
			stub.mockRestore();
		}
	});

	test.each<Flavour>(["navidrome", "legacy"])(
		"on %s, no log line or error holds the key, the password, a token or a salt",
		async (flavour) => {
			const server = serve({ flavour });
			const logs: LogEntry[] = [];
			// A server URL pasted with a credential in its query must not carry it onward.
			const pasted = (url: string) => `${url}?u=${fakeUsername}&p=${fakePassword}`;
			const grant = { ...passwordGrant(server.url), serverUrl: pasted(server.url) };
			const failing = serve({
				flavour,
				routes: [on("getPlaylists", () => new Response(null, { status: 500 }))],
			});

			await readInputs({ source: "chosen", playlists: "Morning, Nothing*" }, grant, logs);
			const texts = [
				(await failure({ ...grant, secret: `${fakePassword}-wrong` }, logs)).message,
				(await failure({ ...grant, serverUrl: pasted(failing.url) }, logs)).message,
				(await failure({ ...grant, serverUrl: pasted(await unreachableUrl()) }, logs)).message,
				...(flavour === "navidrome"
					? [
							JSON.stringify(await testConnection(keyGrant(server.url), logs)),
							(await failure({ serverUrl: server.url, secret: `${fakeApiKey}-wrong` }, logs))
								.message,
						]
					: []),
				...logs.map((entry) => entry.message),
			];

			const sent = [...server.requests, ...failing.requests].map(parametersOf);
			const secrets = [
				fakePassword,
				fakeApiKey,
				...sent.flatMap((parameters) => [parameters.get("t"), parameters.get("s")]),
			].filter((secret) => secret != null);
			expect(secrets.length).toBeGreaterThan(8);
			expect(texts.filter((text) => secrets.some((secret) => text.includes(secret)))).toEqual([]);
			expect(texts.filter((text) => /\?\S*=/.test(text))).toEqual([]);
		},
	);
});

describe("test()", () => {
	test.each<[string, Flavour, (serverUrl: string) => Grant]>([
		["a username and password", "navidrome", passwordGrant],
		["an API key", "navidrome", keyGrant],
		["a username and password", "gonic", passwordGrant],
		["a username and password", "legacy", passwordGrant],
	])("ok with %s on %s, after the probe and one signed-in ping", async (_, flavour, grant) => {
		const server = serve({ flavour });

		expect(await testConnection(grant(server.url))).toEqual({ ok: true });
		expect(endpoints(server.requests)).toEqual(["getOpenSubsonicExtensions", "ping"]);
	});

	test("invalid-credentials when the server refuses the password, after one signed-in request", async () => {
		const server = serve();

		const result = await testConnection({ ...passwordGrant(server.url), secret: "wrong" });

		expect(result).toMatchObject({ ok: false, code: "invalid-credentials" });
		expect(endpoints(signedIn(server.requests))).toEqual(["ping"]);
	});

	test("unreachable when nothing answers", async () => {
		const result = await testConnection(passwordGrant(await unreachableUrl()));

		expect(result).toMatchObject({ ok: false, code: "unreachable" });
	});

	test("misconfigured, with the status, for a service-error", async () => {
		const server = serve({ routes: [on("ping", () => new Response(null, { status: 404 }))] });

		expect(await testConnection(passwordGrant(server.url))).toMatchObject({
			ok: false,
			code: "misconfigured",
			message: expect.stringContaining("404"),
		});
	});
});

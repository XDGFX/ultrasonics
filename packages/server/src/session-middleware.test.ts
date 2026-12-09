import { describe, expect, test } from "bun:test";
import { ErrorBody, InstanceInfo, RedirectUri } from "./api.ts";
import { letsIn } from "./auth-source-setting.ts";
import { type IpRange, parseIpRange } from "./ip-range.ts";
import { PROXY_REFUSAL_MESSAGE, REVERSE_PROXY_PAGE } from "./session-middleware.ts";
import { bodyOf, CLIENT_ADDRESS_HEADER, useTestApp } from "./test-support.ts";

const testApp = useTestApp();

const from = (address: string, headers: Record<string, string> = {}) => ({
	[CLIENT_ADDRESS_HEADER]: address,
	...headers,
});

const countRows = (sqlite: import("bun:sqlite").Database, table: string) =>
	(sqlite.query(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;

describe("bootstrapped", () => {
	test("resolves the install's account with no cookie and no sessions row", async () => {
		const { call, raw } = await testApp();
		const response = await call("POST", "/api/applets", {
			name: "mine",
			enabled: true,
			definition: {
				inputs: [{ plugin: "source", settings: { playlist: "a" } }],
				modifiers: [],
				outputs: [{ plugin: "plex", settings: {} }],
			},
		});
		expect(response.status).toBe(201);
		expect(response.headers.get("Set-Cookie")).toBeNull();
		expect(raw((sqlite) => countRows(sqlite, "sessions"))).toBe(0);
	});

	const exposureSeenFrom = async (
		call: Awaited<ReturnType<typeof testApp>>["call"],
		address: string,
		headers: Record<string, string> = {},
	) =>
		(
			await bodyOf(
				await call("GET", "/api/instance", undefined, from(address, headers)),
				InstanceInfo,
			)
		).exposure;

	test("a public address is warned about once and never blocked", async () => {
		const { call, logger } = await testApp();
		for (let i = 0; i < 2; i++) {
			const response = await call("GET", "/api/applets", undefined, from("203.0.113.9"));
			expect(response.status).toBe(200);
		}
		expect(logger.lines.filter((line) => line.includes("203.0.113.9"))).toEqual([
			expect.stringMatching(/^warn:/),
		]);
	});

	test("the warning sends its reader to the reverse proxy page", async () => {
		const { call, logger } = await testApp();
		await call("GET", "/api/applets", undefined, from("203.0.113.9"));
		expect(logger.lines.find((line) => line.includes("203.0.113.9"))).toContain(REVERSE_PROXY_PAGE);
	});

	test("a recorded exposure is shown only while the source is bootstrapped", async () => {
		const { call } = await testApp({ trustedProxies: ["172.18.0.2"] });
		await call("GET", "/api/applets", undefined, from("203.0.113.9"));
		const throughProxy = from("172.18.0.2", { "Remote-User": "cal" });

		await call("PUT", "/api/instance/auth-source", { source: "proxy" }, throughProxy);

		expect(await exposureSeenFrom(call, "172.18.0.2", { "Remote-User": "cal" })).toBeNull();
	});

	test("the first public request is shown to a private visitor, with when and from where", async () => {
		const { call, clock } = await testApp();
		const first = clock.now;
		await call("GET", "/api/applets", undefined, from("203.0.113.9"));
		clock.now += 60_000;
		await call("GET", "/api/applets", undefined, from("198.51.100.4"));

		expect(await exposureSeenFrom(call, "192.168.1.20")).toEqual({
			at: first,
			address: "203.0.113.9",
		});
	});

	test("dismissing clears the record until the next public request", async () => {
		const { call, clock } = await testApp();
		await call("GET", "/api/applets", undefined, from("203.0.113.9"));

		const dismissed = await call(
			"DELETE",
			"/api/instance/exposure",
			undefined,
			from("192.168.1.20"),
		);
		expect(dismissed.status).toBe(204);
		expect(await exposureSeenFrom(call, "192.168.1.20")).toBeNull();

		clock.now += 60_000;
		await call("GET", "/api/applets", undefined, from("198.51.100.4"));
		expect(await exposureSeenFrom(call, "192.168.1.20")).toEqual({
			at: clock.now,
			address: "198.51.100.4",
		});
	});

	test.each([
		"127.0.0.1",
		"10.1.2.3",
		"172.20.0.5",
		"192.168.1.20",
		"169.254.10.1",
		"100.101.102.103",
		"::1",
		"fe80::1",
		"fd7a:115c:a1e0::1",
		"::ffff:192.168.1.20",
	])("%s is private and not recorded", async (address) => {
		const { call, logger } = await testApp();
		expect(await exposureSeenFrom(call, address)).toBeNull();
		expect(logger.lines.filter((line) => line.includes(address))).toEqual([]);
	});

	test("an IPv4 client of a dual-stack listener is recorded by its IPv4 address", async () => {
		const { call } = await testApp();
		expect(await exposureSeenFrom(call, "::ffff:203.0.113.9")).toMatchObject({
			address: "203.0.113.9",
		});
	});

	test("a public IPv6 address is recorded", async () => {
		const { call } = await testApp();
		expect(await exposureSeenFrom(call, "2001:db8::7")).toMatchObject({ address: "2001:db8::7" });
	});
});

describe("proxy", () => {
	const proxied = () => testApp({ authSource: "proxy", trustedProxies: ["172.18.0.0/16"] });

	test("the source is read per request, so a switch applies to the next one", async () => {
		const { call } = await testApp({ trustedProxies: ["172.18.0.0/16"] });
		const before = await call("GET", "/api/applets", undefined, from("192.168.1.20"));

		await call(
			"PUT",
			"/api/instance/auth-source",
			{ source: "proxy" },
			from("172.18.0.2", { "Remote-User": "cal" }),
		);

		expect(before.status).toBe(200);
		expect((await call("GET", "/api/applets", undefined, from("192.168.1.20"))).status).toBe(401);
	});

	test("a trusted address with the header reaches the account; each request's user is logged, not stored", async () => {
		const { call, logger, raw } = await proxied();
		for (const user of ["cal", "cal", "sam"]) {
			const response = await call(
				"GET",
				"/api/instance",
				undefined,
				from("172.18.0.2", { "Remote-User": user }),
			);
			expect(response.status).toBe(200);
		}
		expect(logger.lines.filter((line) => /"(cal|sam)"/.test(line))).toEqual([
			expect.stringContaining('"cal"'),
			expect.stringContaining('"cal"'),
			expect.stringContaining('"sam"'),
		]);
		expect(raw((sqlite) => countRows(sqlite, "sessions"))).toBe(0);
		expect(raw((sqlite) => countRows(sqlite, "federated_identities"))).toBe(0);
	});

	test.each([
		["a trusted address without the header", "172.18.0.2", {}],
		["a trusted address with an empty header", "172.18.0.2", { "Remote-User": "  " }],
		["an untrusted address with the header", "192.168.1.20", { "Remote-User": "cal" }],
	])("%s is 401, with no fallback", async (_, address, headers) => {
		const { call } = await proxied();
		const response = await call("GET", "/api/applets", undefined, from(address, headers));
		expect(response.status).toBe(401);
		expect(await bodyOf(response, ErrorBody)).toEqual({ message: PROXY_REFUSAL_MESSAGE });
	});

	test("the login header is read per request, so a saved change applies at once", async () => {
		const { call } = await proxied();
		const oldHeader = from("172.18.0.2", { "Remote-User": "cal" });
		const newHeader = from("172.18.0.2", { "X-Forwarded-User": "cal" });

		const saved = await call(
			"PUT",
			"/api/instance/auth-source",
			{ proxyUserHeader: "X-Forwarded-User" },
			{ ...oldHeader, ...newHeader },
		);

		expect(saved.status).toBe(200);
		expect((await call("GET", "/api/applets", undefined, oldHeader)).status).toBe(401);
		expect((await call("GET", "/api/applets", undefined, newHeader)).status).toBe(200);
	});
});

describe("letsIn", () => {
	const settings = { ranges: [parseIpRange("172.18.0.0/16") as IpRange] };

	// ADR-0015 §4's table: only a trusted address naming a user gets in.
	test.each([
		["a trusted address with a user", "172.18.0.2", "cal", true],
		["a trusted address with no header", "172.18.0.2", undefined, false],
		["a trusted address with an empty header", "172.18.0.2", "  ", false],
		["an untrusted address with a user", "192.168.1.20", "cal", false],
		["no address with a user", undefined, "cal", false],
	])("%s: %p", (_, address, header, expected) => {
		expect(letsIn(settings, address, header)).toBe(expected);
	});
});

describe("forwarded headers", () => {
	const forwarded = { "X-Forwarded-Proto": "https", "X-Forwarded-Host": "music.example.com" };

	test("are honoured from a trusted proxy", async () => {
		const { call } = await testApp({ trustedProxies: ["172.18.0.0/16"] });
		const response = await call(
			"GET",
			"/api/services/spotify/redirect-uri",
			undefined,
			from("172.18.0.2", { Host: "ultrasonics:5000", ...forwarded }),
		);
		expect(await bodyOf(response, RedirectUri)).toEqual({
			redirectUri: "https://music.example.com/services/spotify",
			register: true,
		});
	});

	test("follow the trusted addresses saved since the app started", async () => {
		const { call } = await testApp({ trustedProxies: ["172.18.0.0/16"] });
		await call("PUT", "/api/instance/auth-source", { trustedProxies: ["10.0.0.2"] });

		const redirectFrom = async (address: string) =>
			bodyOf(
				await call(
					"GET",
					"/api/services/spotify/redirect-uri",
					undefined,
					from(address, { Host: "ultrasonics:5000", ...forwarded }),
				),
				RedirectUri,
			);

		expect((await redirectFrom("10.0.0.2")).redirectUri).toBe(
			"https://music.example.com/services/spotify",
		);
		expect((await redirectFrom("172.18.0.2")).redirectUri).not.toContain("music.example.com");
	});

	test("are ignored from any other address", async () => {
		const { call } = await testApp({ trustedProxies: ["172.18.0.0/16"] });
		const response = await call(
			"GET",
			"/api/services/spotify/redirect-uri",
			undefined,
			from("192.168.1.20", { Host: "192.168.1.50:5000", ...forwarded }),
		);
		expect(await bodyOf(response, RedirectUri)).toEqual({
			// The plain LAN origin, so Spotify's rule sends the return to loopback (spec #136).
			redirectUri: "http://127.0.0.1:5000/services/spotify",
			register: true,
		});
	});
});

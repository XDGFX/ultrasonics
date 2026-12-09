import { describe, expect, test } from "bun:test";
import { AuthSourceSettings, IssuesBody, PROXY_USER_HEADER_MESSAGE } from "./api.ts";
import { AUTH_SOURCE_ISSUES } from "./auth-source-routes.ts";
import { DEFAULT_AUTH_SOURCE } from "./auth-source-setting.ts";
import { bodyOf, CLIENT_ADDRESS_HEADER, type TestApp, useTestApp } from "./test-support.ts";

const testApp = useTestApp();

const PATH = "/api/instance/auth-source";
const PROXY = "172.30.0.2";
const LAN = "192.168.1.20";

/** Headers for a request from `address`, logged in as `user` when given. */
const from = (address: string, user?: string) => ({
	[CLIENT_ADDRESS_HEADER]: address,
	...(user === undefined ? {} : { "Remote-User": user }),
});
const throughProxy = from(PROXY, "cal");

const NOTHING_FIXED = { source: false, trustedProxies: false, proxyUserHeader: false };

const settingsOf = async (call: TestApp["call"], headers = from(LAN)) =>
	bodyOf(await call("GET", PATH, undefined, headers), AuthSourceSettings);

async function refused(response: Response) {
	expect(response.status).toBe(422);
	return (await bodyOf(response, IssuesBody)).issues;
}

describe("GET", () => {
	test("with nothing stored, answers the defaults, none fixed", async () => {
		const { call } = await testApp();
		expect(await settingsOf(call)).toEqual({
			source: "bootstrapped",
			trustedProxies: [],
			proxyUserHeader: DEFAULT_AUTH_SOURCE.proxyUserHeader,
			fixed: NOTHING_FIXED,
		});
	});

	test("answers the stored settings", async () => {
		const { call } = await testApp({ authSource: "proxy", trustedProxies: [PROXY] });
		expect(await settingsOf(call, throughProxy)).toMatchObject({
			source: "proxy",
			trustedProxies: [PROXY],
			fixed: NOTHING_FIXED,
		});
	});

	test.each([
		["source", { source: "bootstrapped" }],
		["trustedProxies", { trustedProxies: ["10.0.0.0/8"] }],
		["proxyUserHeader", { proxyUserHeader: "X-Forwarded-User" }],
	] as const)(
		"marks %s fixed when configuration sets it, with its value",
		async (field, configured) => {
			const { call } = await testApp({ configured });
			const settings = await settingsOf(call);
			expect(settings).toMatchObject(configured);
			expect(settings.fixed).toEqual({ ...NOTHING_FIXED, [field]: true });
		},
	);
});

describe("PUT to proxy", () => {
	const toProxy = { source: "proxy", trustedProxies: [PROXY] };

	test("from an untrusted address is refused at the addresses, storing nothing", async () => {
		const t = await testApp();

		const issues = await refused(await t.call("PUT", PATH, toProxy, from(LAN, "cal")));

		expect(issues).toEqual([
			{ path: ["trustedProxies"], message: AUTH_SOURCE_ISSUES.untrusted(LAN) },
		]);
		expect((await t.call("GET", "/api/applets", undefined, from(LAN))).status).toBe(200);
		expect((await settingsOf((await t.restart()).call)).source).toBe("bootstrapped");
	});

	test("names an IPv4 client of a dual-stack listener by its IPv4 address", async () => {
		const { call } = await testApp();
		const issues = await refused(await call("PUT", PATH, toProxy, from(`::ffff:${LAN}`)));
		expect(issues[0]?.message).toBe(AUTH_SOURCE_ISSUES.untrusted(LAN));
	});

	test.each([
		["no", undefined],
		["an empty", "  "],
	])("from a trusted address with %s login header is refused at the header", async (_, user) => {
		const { call } = await testApp();
		const issues = await refused(await call("PUT", PATH, toProxy, from(PROXY, user)));
		expect(issues).toEqual([
			{
				path: ["proxyUserHeader"],
				message: AUTH_SOURCE_ISSUES.noHeader(DEFAULT_AUTH_SOURCE.proxyUserHeader),
			},
		]);
	});

	test("judges the header the change names, not the one in effect", async () => {
		const { call } = await testApp();
		const change = { ...toProxy, proxyUserHeader: "X-Forwarded-User" };

		const issues = await refused(await call("PUT", PATH, change, throughProxy));

		expect(issues[0]?.message).toBe(AUTH_SOURCE_ISSUES.noHeader("X-Forwarded-User"));
	});

	test("never believes a forwarded address", async () => {
		const { call } = await testApp();
		const forwarded = { ...from(LAN, "cal"), "X-Forwarded-For": PROXY, "X-Real-IP": PROXY };
		expect(await refused(await call("PUT", PATH, toProxy, forwarded))).toHaveLength(1);
	});

	test("through the proxy is stored, and applies from the next request", async () => {
		const t = await testApp();

		const response = await t.call("PUT", PATH, toProxy, throughProxy);

		expect(response.status).toBe(200);
		expect(await bodyOf(response, AuthSourceSettings)).toMatchObject(toProxy);
		expect((await t.call("GET", "/api/applets", undefined, from(LAN, "cal"))).status).toBe(401);
		expect((await t.call("GET", "/api/applets", undefined, throughProxy)).status).toBe(200);
		expect((await settingsOf((await t.restart()).call, throughProxy)).source).toBe("proxy");
	});
});

describe("PUT while on proxy", () => {
	const onProxy = () => testApp({ authSource: "proxy", trustedProxies: [PROXY] });

	test("an edit of the addresses that drops the request's own is refused", async () => {
		const { call } = await onProxy();
		const issues = await refused(
			await call("PUT", PATH, { trustedProxies: ["172.30.0.3"] }, throughProxy),
		);
		expect(issues).toEqual([
			{ path: ["trustedProxies"], message: AUTH_SOURCE_ISSUES.untrusted(PROXY) },
		]);
	});

	test("back to bootstrapped through the proxy lets an untrusted request in again", async () => {
		const { call } = await onProxy();

		const response = await call("PUT", PATH, { source: "bootstrapped" }, throughProxy);

		expect(response.status).toBe(200);
		expect((await call("GET", "/api/applets", undefined, from(LAN))).status).toBe(200);
	});
});

describe("PUT refusals", () => {
	test.each([
		["source", "AUTH_SOURCE", { source: "proxy" }, { source: "bootstrapped" }],
		[
			"trustedProxies",
			"TRUSTED_PROXIES",
			{ trustedProxies: [PROXY] },
			{ trustedProxies: ["10.0.0.1"] },
		],
		[
			"proxyUserHeader",
			"PROXY_USER_HEADER",
			{ proxyUserHeader: "X-User" },
			{ proxyUserHeader: "Remote-User" },
		],
	] as const)(
		"a fixed %s is refused with another value, naming %s",
		async (field, name, configured, change) => {
			const { call } = await testApp({ configured: { trustedProxies: [PROXY], ...configured } });

			const issues = await refused(await call("PUT", PATH, change, throughProxy));

			expect(issues).toEqual([{ path: [field], message: AUTH_SOURCE_ISSUES.fixed(name) }]);
		},
	);

	test("a fixed field sent with its configured value is accepted", async () => {
		const { call } = await testApp({ configured: { trustedProxies: [PROXY] } });

		const response = await call(
			"PUT",
			PATH,
			{ source: "proxy", trustedProxies: [PROXY], proxyUserHeader: "Remote-User" },
			throughProxy,
		);

		expect(response.status).toBe(200);
	});

	test("a trusted address that isn't one is refused at its index", async () => {
		const { call } = await testApp();
		const issues = await refused(
			await call("PUT", PATH, { trustedProxies: ["10.0.0.0/8", " 300.1.1.1 "] }),
		);
		expect(issues).toEqual([
			{ path: ["trustedProxies", 1], message: AUTH_SOURCE_ISSUES.notAnAddress("300.1.1.1") },
		]);
	});

	test("a header name with a space in it is refused", async () => {
		const { call } = await testApp();
		const issues = await refused(await call("PUT", PATH, { proxyUserHeader: "Remote User" }));
		expect(issues).toEqual([{ path: ["proxyUserHeader"], message: PROXY_USER_HEADER_MESSAGE }]);
	});

	test("proxy with no trusted addresses is refused at the addresses", async () => {
		const { call } = await testApp();
		const issues = await refused(await call("PUT", PATH, { source: "proxy" }, throughProxy));
		expect(issues).toEqual([
			{ path: ["trustedProxies"], message: AUTH_SOURCE_ISSUES.noTrustedProxies },
		]);
	});

	test("oauth is not a source the API takes", async () => {
		const { call } = await testApp();
		const issues = await refused(await call("PUT", PATH, { source: "oauth" }));
		expect(issues.map((issue) => issue.path)).toEqual([["source"]]);
	});
});

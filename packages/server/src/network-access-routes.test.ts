import { describe, expect, test } from "bun:test";
import { IssuesBody, NetworkAccess } from "./api.ts";
import { NETWORK_ACCESS_FIXED, NETWORK_ACCESS_KEY } from "./network-access.ts";
import { bodyOf, type TestApp, useTestApp } from "./test-support.ts";

const testApp = useTestApp();

const PATH = "/api/instance/network-access";

/** The stored row, read and written past every module, as the database holds it. */
const storedChoice = (t: TestApp) =>
	t.raw((sqlite) => {
		const row = sqlite
			.query<{ value: string }, [string]>("SELECT value FROM instance_settings WHERE key = ?")
			.get(NETWORK_ACCESS_KEY);
		return row ? JSON.parse(row.value) : undefined;
	});
const storeChoice = (t: TestApp, choice: { open: boolean }) =>
	t.raw((sqlite) =>
		sqlite
			.query("INSERT OR REPLACE INTO instance_settings (key, value) VALUES (?, ?)")
			.run(NETWORK_ACCESS_KEY, JSON.stringify(choice)),
	);

const networkAccessOf = async (call: TestApp["call"]) =>
	bodyOf(await call("GET", PATH), NetworkAccess.nullable());

describe("GET", () => {
	test("is null when the build doesn't offer network access", async () => {
		const { call } = await testApp();
		expect(await networkAccessOf(call)).toBeNull();
	});

	test("with nothing stored, is this computer only, and not fixed", async () => {
		const { call } = await testApp({ offersNetworkAccess: true });
		expect(await networkAccessOf(call)).toEqual({
			open: false,
			listeningOpen: false,
			fixed: false,
		});
	});

	test("answers the stored choice, which the server listens on", async () => {
		const t = await testApp({ offersNetworkAccess: true });
		storeChoice(t, { open: true });
		expect(await networkAccessOf((await t.restart()).call)).toEqual({
			open: true,
			listeningOpen: true,
			fixed: false,
		});
	});

	test.each([
		["0.0.0.0", true],
		["127.0.0.1", false],
	])("with HOST=%s over a stored choice, open is %p and fixed", async (host, open) => {
		const t = await testApp({ offersNetworkAccess: true, host });
		storeChoice(t, { open: !open });
		expect(await networkAccessOf((await t.restart()).call)).toEqual({
			open,
			listeningOpen: open,
			fixed: true,
		});
	});
});

describe("PUT", () => {
	test("stores the choice, and what the server listens on changes only at the next start", async () => {
		const t = await testApp({ offersNetworkAccess: true });

		const saved = await bodyOf(await t.call("PUT", PATH, { open: true }), NetworkAccess);

		expect(saved).toEqual({ open: true, listeningOpen: false, fixed: false });
		expect(await networkAccessOf(t.call)).toEqual(saved);
		expect(storedChoice(t)).toEqual({ open: true });
		expect(await networkAccessOf((await t.restart()).call)).toEqual({
			open: true,
			listeningOpen: true,
			fixed: false,
		});
	});

	test("a choice HOST fixes is refused at open when it differs, storing nothing", async () => {
		const t = await testApp({ offersNetworkAccess: true, host: "127.0.0.1" });

		const response = await t.call("PUT", PATH, { open: true });

		expect(response.status).toBe(422);
		expect((await bodyOf(response, IssuesBody)).issues).toEqual([
			{ path: ["open"], message: NETWORK_ACCESS_FIXED },
		]);
		expect(storedChoice(t)).toBeUndefined();
	});

	test("a choice HOST fixes, sent with its own value, answers it unchanged", async () => {
		const { call } = await testApp({ offersNetworkAccess: true, host: "0.0.0.0" });
		const response = await call("PUT", PATH, { open: true });
		expect(await bodyOf(response, NetworkAccess)).toEqual({
			open: true,
			listeningOpen: true,
			fixed: true,
		});
	});

	test("is 404 when the build doesn't offer network access", async () => {
		const { call } = await testApp();
		expect((await call("PUT", PATH, { open: true })).status).toBe(404);
	});

	test("refuses a body with anything but open", async () => {
		const { call } = await testApp({ offersNetworkAccess: true });
		expect((await call("PUT", PATH, { open: true, host: "0.0.0.0" })).status).toBe(422);
	});
});

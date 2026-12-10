import { describe, expect, test } from "bun:test";
import { FOREIGN_HOST_MESSAGE } from "./host-check.ts";
import { useTestApp } from "./test-support.ts";

const testApp = useTestApp();

const FOREIGN = [
	"evil.example",
	"evil.example:5200",
	"127.0.0.1.evil.example",
	"192.168.1.20:5200",
];
const OWN = ["127.0.0.1:5200", "localhost:5200", "[::1]:5200", "127.0.0.1", "localhost", "[::1]"];

describe("listening only on this computer", () => {
	test.each(FOREIGN)("refuses Host %s with 403, before the session", async (host) => {
		const { call } = await testApp({ offersNetworkAccess: true });
		for (const path of ["/api/instance", "/api/hooks/anything", "/"]) {
			const response = await call("GET", path, undefined, { Host: host });
			expect(response.status).toBe(403);
			expect(await response.text()).toBe(FOREIGN_HOST_MESSAGE);
		}
	});

	test.each(OWN)("answers Host %s", async (host) => {
		const { call } = await testApp({ offersNetworkAccess: true });
		expect((await call("GET", "/api/instance", undefined, { Host: host })).status).toBe(200);
	});

	test("applies when HOST makes a build without the setting listen on loopback", async () => {
		const { call } = await testApp({ host: "127.0.0.1" });
		expect((await call("GET", "/api/instance", undefined, { Host: "evil.example" })).status).toBe(
			403,
		);
	});
});

describe("listening on every interface", () => {
	test.each([
		["a build without the setting", {}],
		["network access open", { offersNetworkAccess: true, host: "0.0.0.0" }],
	])("with %s, refuses nothing for its Host", async (_, options) => {
		const { call } = await testApp(options);
		for (const host of FOREIGN) {
			expect((await call("GET", "/api/instance", undefined, { Host: host })).status).toBe(200);
		}
	});
});

import { afterEach, describe, expect, test } from "bun:test";
import {
	type FakeTidal,
	type FakeTidalOptions,
	fakeCountry,
	fakeToken,
	isrcsPerRequest,
	on,
	startFakeTidal,
} from "../test/fake-tidal.ts";
import { isrcsPerLookup, TidalClient } from "./tidal-client.ts";

// The ISRC lookup is the client's own seam until the output (spec #265) matches through it.

let fake: FakeTidal | undefined;
afterEach(async () => {
	await fake?.stop();
	fake = undefined;
});

function clientFor(options: FakeTidalOptions = {}, token = fakeToken) {
	fake = startFakeTidal(options);
	const client = new TidalClient({
		apiBase: fake.apiBase,
		accessToken: async () => token,
		log: { debug() {}, info() {}, warn() {}, error() {} },
		sleep: async () => {},
	});
	return { client, server: fake };
}

const known = ["FRZ111100010", "USQX91300108"];

describe("the ISRC lookup", () => {
	test("finds tracks by ISRC with their artists and albums, in the account's country", async () => {
		const { client, server } = clientFor({ isrcLookup: "accepted" });
		const lookup = await client.lookUpIsrcs([...known, "ZZZZZ0000000"], fakeCountry);
		expect(lookup).toEqual({
			available: true,
			songs: [
				expect.objectContaining({
					title: "Midnight City",
					artists: ["M83"],
					album: "Hurry Up, We're Dreaming",
					isrc: "FRZ111100010",
					id: { tidal: "3001" },
				}),
				expect.objectContaining({
					title: "Get Lucky (Radio Edit)",
					isrc: "USQX91300108",
					id: { tidal: "3002" },
				}),
			],
		});
		const [request] = server.requests;
		expect(request?.path).toBe("/tracks");
		expect(request?.query.get("filter[isrc]")).toBe(`${known.join(",")},ZZZZZ0000000`);
		expect(request?.query.get("countryCode")).toBe(fakeCountry);
		expect(request?.query.get("include")).toBe("artists,albums");
	});

	for (const answer of ["refused-403", "refused-404"] as const) {
		test(`reports the lookup unavailable when Tidal refuses it (${answer})`, async () => {
			const { client } = clientFor({ isrcLookup: answer });
			expect(await client.lookUpIsrcs(known, fakeCountry)).toEqual({
				available: false,
				status: answer === "refused-403" ? 403 : 404,
			});
		});
	}

	test("returns no songs, without throwing, when Tidal answers with empty data", async () => {
		const { client } = clientFor({ isrcLookup: "empty-200" });
		expect(await client.lookUpIsrcs(known, fakeCountry)).toEqual({ available: true, songs: [] });
	});

	test("sends at most twenty ISRCs a request", async () => {
		expect(isrcsPerLookup).toBe(isrcsPerRequest);
		const { client, server } = clientFor();
		const isrcs = Array.from(
			{ length: isrcsPerLookup + 1 },
			(_, i) => `GBAAA${String(i).padStart(7, "0")}`,
		);
		await expect(client.lookUpIsrcs(isrcs, fakeCountry)).rejects.toBeInstanceOf(RangeError);
		expect(server.requests).toEqual([]);
		expect(await client.lookUpIsrcs(isrcs.slice(0, isrcsPerLookup), fakeCountry)).toEqual({
			available: true,
			songs: [],
		});
	});

	test("a 5xx throws", async () => {
		const { client } = clientFor({
			routes: [on("/tracks", () => new Response("", { status: 503 }))],
		});
		await expect(client.lookUpIsrcs(known, fakeCountry)).rejects.toMatchObject({
			code: "service-error",
			status: 503,
		});
	});

	test("a refused token throws", async () => {
		const { client } = clientFor({}, "stale");
		await expect(client.lookUpIsrcs(known, fakeCountry)).rejects.toMatchObject({
			code: "invalid-credentials",
		});
	});
});

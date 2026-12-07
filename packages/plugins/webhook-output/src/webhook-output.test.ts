import { afterEach, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import {
	createRunContext,
	type LogEntry,
	type LogLevel,
	type OutputResult,
	type Plugin,
	RunPayload,
	type SongDictInput,
} from "@ultrasonics/plugin-sdk";
import { type FakeReceiver, startFakeReceiver, unreachableOrigin } from "../test/fake-receiver.ts";
import { createWebhookOutputPlugin, type WebhookOutputOptions } from "./index.ts";
import { defaultLimits } from "./webhook-output.ts";
import { WebhookPayload } from "./webhook-payload.ts";

const secret = "a-test-secret-of-32-characters!!";
const defaults: WebhookOutputOptions = { ...defaultLimits, timeoutMs: 5_000 };

let fakes: FakeReceiver[] = [];
afterEach(async () => {
	await Promise.all(fakes.map((fake) => fake.stop()));
	fakes = [];
});

function receiver(): FakeReceiver {
	const fake = startFakeReceiver();
	fakes.push(fake);
	return fake;
}

interface Sent {
	result?: OutputResult;
	error?: unknown;
	logs: LogEntry[];
}

interface SendOptions {
	options?: Partial<WebhookOutputOptions>;
	/** What the host's credentials port does; the test secret by default. */
	credentials?: () => Promise<unknown>;
	runId?: string;
}

/** Runs the `outputs` handler through the SDK harness, as the runner would. */
async function send(
	url: string,
	songs: SongDictInput,
	sendOptions: SendOptions = {},
): Promise<Sent> {
	const plugin: Plugin = createWebhookOutputPlugin({ ...defaults, ...sendOptions.options });
	const logs: LogEntry[] = [];
	const payload = RunPayload.parse({
		component: "outputs",
		appletId: "applet-1",
		runId: sendOptions.runId ?? "run-1",
		deadlineMs: Date.now() + 60_000,
		configDir: "/nonexistent",
		persistent: {},
		instance: plugin.instanceSettings.outputs?.parse({ url }),
		songs,
	});
	const context = createRunContext(
		payload,
		{
			credentials:
				sendOptions.credentials ??
				(async () => plugin.auth?.fields.parse({ signingSecret: secret })),
			log: (entry) => logs.push(entry),
		},
		{ declaresAuth: true },
	);
	try {
		return { result: await plugin.run.outputs?.(context), logs };
	} catch (error) {
		return { error, logs };
	}
}

const logged = (logs: LogEntry[], level: LogLevel) =>
	logs.filter((entry) => entry.level === level).map((entry) => entry.message);

/** The signature computed here, independently of the plugin, over the bytes the receiver got. */
const signatureOf = (body: Uint8Array) =>
	`sha256=${createHmac("sha256", Buffer.from(secret, "utf8")).update(body).digest("hex")}`;

const roadTrip = {
	name: "Road trip",
	description: "Long drives",
	id: { spotify: "4AbCdEfGhIjKlMnOpQrStU" },
	songs: [
		{
			title: "Example Song",
			artists: ["First Artist", "Second Artist"],
			album: "Example Album",
			date: "2019-05",
			isrc: "GBAAA1900001",
			durationMs: 215000,
			explicit: false,
			location: "file:///music/First%20Artist/Example%20Song.flac",
			id: { spotify: "7XyZaBcDeFgHiJkLmNoPqR" },
		},
	],
};

const bare = { name: "Bare", id: {}, songs: [{ title: "Only a title", artists: [], id: {} }] };

describe("the request", () => {
	test("is one signed POST of the playlists, answered 200, which marks them written", async () => {
		const fake = receiver();
		const { result } = await send(`${fake.origin}/hooks/ultrasonics`, {
			playlists: [roadTrip, bare],
		});

		expect(fake.requests).toHaveLength(1);
		const [request] = fake.requests;
		if (request === undefined) throw new Error("no request");
		expect(request.method).toBe("POST");
		expect(request.path).toBe("/hooks/ultrasonics");
		const body = WebhookPayload.parse(JSON.parse(new TextDecoder().decode(request.body)));
		expect(body.applet).toEqual({ id: "applet-1" });
		expect(body.run).toEqual({ id: "run-1" });
		expect(body.playlists).toEqual([roadTrip, bare]);
		expect(request.headers.get("X-Ultrasonics-Signature-256")).toBe(signatureOf(request.body));
		expect(result).toEqual({
			playlists: [
				{ status: "written", playlist: 0, unmatched: [] },
				{ status: "written", playlist: 1, unmatched: [] },
			],
		});
	});

	test("carries exactly the four headers, and a compact UTF-8 JSON body", async () => {
		const fake = receiver();
		await send(fake.origin, { playlists: [roadTrip] });

		const [request] = fake.requests;
		if (request === undefined) throw new Error("no request");
		const text = new TextDecoder("utf-8", { fatal: true }).decode(request.body);
		const delivery = WebhookPayload.parse(JSON.parse(text)).delivery;
		expect(text).not.toContain("\n");
		// Bun's client adds its transport headers; every other header is the plugin's.
		const transport = ["host", "connection", "content-length", "accept", "accept-encoding"];
		const own = [...request.headers].filter(([name]) => !transport.includes(name));
		expect(Object.fromEntries(own)).toEqual({
			"content-type": "application/json",
			"user-agent": "ultrasonics (+https://github.com/XDGFX/ultrasonics)",
			"x-ultrasonics-delivery": delivery,
			"x-ultrasonics-signature-256": signatureOf(request.body),
		});
	});

	test("gives each run a new delivery id, the same as its header", async () => {
		const fake = receiver();
		await send(fake.origin, { playlists: [roadTrip] }, { runId: "run-1" });
		await send(fake.origin, { playlists: [roadTrip] }, { runId: "run-2" });

		const deliveries = fake.requests.map((request) => {
			const body = WebhookPayload.parse(JSON.parse(new TextDecoder().decode(request.body)));
			expect(request.headers.get("X-Ultrasonics-Delivery")).toBe(body.delivery);
			return body.delivery;
		});
		expect(deliveries).toHaveLength(2);
		expect(deliveries[0]).not.toBe(deliveries[1]);
	});

	test("timestamps the body when it is built, in UTC with milliseconds", async () => {
		const fake = receiver();
		const before = Date.now();
		await send(fake.origin, { playlists: [roadTrip] });

		const [request] = fake.requests;
		if (request === undefined) throw new Error("no request");
		const { sentAt } = WebhookPayload.parse(JSON.parse(new TextDecoder().decode(request.body)));
		expect(sentAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
		expect(Date.parse(sentAt)).toBeGreaterThanOrEqual(before);
	});
});

describe("empty playlists", () => {
	test("are skipped as empty and left out of the body, the rest sent in order", async () => {
		const fake = receiver();
		const empty = { name: "Nothing yet", songs: [] };
		const { result } = await send(fake.origin, { playlists: [empty, roadTrip, empty, bare] });

		const [request] = fake.requests;
		if (request === undefined) throw new Error("no request");
		const body = WebhookPayload.parse(JSON.parse(new TextDecoder().decode(request.body)));
		expect(body.playlists).toEqual([roadTrip, bare]);
		expect(result?.playlists).toEqual([
			{ status: "skipped", playlist: 0, code: "empty", message: expect.any(String) },
			{ status: "written", playlist: 1, unmatched: [] },
			{ status: "skipped", playlist: 2, code: "empty", message: expect.any(String) },
			{ status: "written", playlist: 3, unmatched: [] },
		]);
		expect(result?.playlists[0]).toMatchObject({
			message: `Playlist "Nothing yet" has no songs, so it wasn't sent.`,
		});
	});

	test("alone make no request at all", async () => {
		const fake = receiver();
		const { result } = await send(fake.origin, { playlists: [{ name: "Nothing yet", songs: [] }] });

		expect(fake.requests).toHaveLength(0);
		expect(result?.playlists).toEqual([
			{ status: "skipped", playlist: 0, code: "empty", message: expect.any(String) },
		]);
	});
});

describe("the answer", () => {
	test.each([200, 204])(
		"%i marks every sent playlist written, and logs one info line",
		async (status) => {
			const fake = receiver();
			fake.answer = status;
			const { result, logs } = await send(fake.origin, { playlists: [roadTrip, bare] });

			expect(result?.playlists.map((entry) => entry.status)).toEqual(["written", "written"]);
			expect(logs).toHaveLength(1);
			expect(logged(logs, "info")).toEqual([
				expect.stringMatching(
					new RegExp(
						`^Sent 2 playlists \\(2 songs, \\d+ bytes\\) to ${fake.origin}, which answered ${status}$`,
					),
				),
			]);
		},
	);

	test.each([400, 500])("%i marks every sent playlist failed as refused", async (status) => {
		const fake = receiver();
		fake.answer = status;
		const { result } = await send(fake.origin, { playlists: [roadTrip, bare] });

		const message = `${fake.origin} answered ${status}.`;
		expect(result?.playlists).toEqual([
			{ status: "failed", playlist: 0, code: "refused", message },
			{ status: "failed", playlist: 1, code: "refused", message },
		]);
	});

	test.each([301, 302])(
		"%i marks every sent playlist failed as redirected, unfollowed",
		async (status) => {
			const fake = receiver();
			fake.answer = status;
			const { result } = await send(fake.origin, { playlists: [roadTrip, bare] });

			expect(fake.requests).toHaveLength(1);
			const message = `${fake.origin} answered with a redirect (${status}). Enter the address it redirects to.`;
			expect(result?.playlists).toEqual([
				{ status: "failed", playlist: 0, code: "redirected", message },
				{ status: "failed", playlist: 1, code: "redirected", message },
			]);
		},
	);

	test("a body past the limit fails as too-large, and nothing is sent", async () => {
		const fake = receiver();
		const { result } = await send(
			fake.origin,
			{ playlists: [roadTrip, bare] },
			{ options: { maxBodyBytes: 100 } },
		);

		expect(fake.requests).toHaveLength(0);
		expect(result?.playlists.map((entry) => entry.status === "failed" && entry.code)).toEqual([
			"too-large",
			"too-large",
		]);
		expect(result?.playlists[0]).toMatchObject({
			message: expect.stringContaining("past the 100 bytes limit"),
		});
	});

	test("a closed port throws, naming the origin", async () => {
		const origin = await unreachableOrigin();
		const { error } = await send(`${origin}/hooks`, { playlists: [roadTrip] });

		expect(error).toBeInstanceOf(Error);
		expect((error as Error).message).toStartWith(`Couldn't reach ${origin} (`);
	});

	test("no status within the timeout throws, naming the origin and the timeout", async () => {
		const fake = receiver();
		fake.answer = "never";
		const { error } = await send(
			fake.origin,
			{ playlists: [roadTrip] },
			{ options: { timeoutMs: 50 } },
		);

		expect(error).toBeInstanceOf(Error);
		expect((error as Error).message).toBe(`${fake.origin} didn't answer within 50 milliseconds.`);
	});

	test("a timeout of whole seconds reads in seconds", async () => {
		const fake = receiver();
		fake.answer = "never";
		const { error } = await send(
			fake.origin,
			{ playlists: [roadTrip] },
			{ options: { timeoutMs: 1_000 } },
		);
		expect((error as Error).message).toBe(`${fake.origin} didn't answer within 1 second.`);
	});
});

describe("the address's path and query", () => {
	const token = "s3cr3t-t0ken";

	test.each([200, 302, 500, "never"] as const)(
		"stay out of every log line and message, as does the response body, on %p",
		async (answer) => {
			const fake = receiver();
			fake.answer = answer;
			fake.responseBody = "the receiver's own words";
			const { result, error, logs } = await send(
				`${fake.origin}/hooks/${token}?key=${token}`,
				{ playlists: [roadTrip] },
				{ options: { timeoutMs: 50 } },
			);

			expect(fake.requests[0]?.path).toBe(`/hooks/${token}`);
			const words = [
				...logs.map((entry) => entry.message),
				...(result?.playlists.flatMap((entry) => ("message" in entry ? [entry.message] : [])) ??
					[]),
				...(error instanceof Error ? [error.message] : []),
			];
			expect(words.length).toBeGreaterThan(0);
			for (const text of words) {
				expect(text).toContain(fake.origin);
				expect(text).not.toContain(token);
				expect(text).not.toContain("own words");
			}
		},
	);

	test("stay out of the message when the receiver can't be reached", async () => {
		const origin = await unreachableOrigin();
		const { error } = await send(`${origin}/hooks/${token}?key=${token}`, {
			playlists: [roadTrip],
		});

		expect((error as Error).message).toContain(origin);
		expect((error as Error).message).not.toContain(token);
	});
});

describe("with no grant", () => {
	test("the handler rejects with the AuthFailure the host gives, and sends nothing", async () => {
		const fake = receiver();
		const failure = {
			service: "webhook-output",
			code: "not-connected",
			message: "Connect webhook-output first",
		};
		const { error } = await send(
			fake.origin,
			{ playlists: [roadTrip] },
			{ credentials: () => Promise.reject(failure) },
		);

		expect(error).toEqual(failure);
		expect(fake.requests).toHaveLength(0);
	});
});

describe("the form", () => {
	const plugin: Plugin = createWebhookOutputPlugin(defaults);

	const urlProblems = (url: string) => {
		const parsed = plugin.instanceSettings.outputs?.safeParse({ url });
		return parsed?.success ? [] : (parsed?.error.issues.map((issue) => issue.message) ?? []);
	};
	const secretProblems = (signingSecret: string) => {
		const parsed = plugin.auth?.fields.safeParse({ signingSecret });
		return parsed?.success ? [] : (parsed?.error.issues.map((issue) => issue.message) ?? []);
	};

	test.each([
		["", "Enter the address to send to, such as http://192.168.1.10:9000/hooks/ultrasonics"],
		["   ", "Enter the address to send to, such as http://192.168.1.10:9000/hooks/ultrasonics"],
		["not a url", "Expected an address starting http:// or https://"],
		["ftp://192.168.1.10/hooks", "Expected an address starting http:// or https://"],
		[
			"http://user:pass@192.168.1.10:9000/hooks",
			"Leave the username and password out of the address",
		],
		["http://user@192.168.1.10:9000/hooks", "Leave the username and password out of the address"],
	])("refuses the address %p with one message saying what to change", (url, message) => {
		expect(urlProblems(url)).toEqual([message]);
	});

	test("accepts private, loopback and https addresses, trimmed", () => {
		for (const url of [
			"http://127.0.0.1:9000/x",
			"http://192.168.1.10/hooks?t=1#f",
			"https://example.net",
		]) {
			expect(urlProblems(url)).toEqual([]);
		}
		expect(plugin.instanceSettings.outputs?.parse({ url: " http://10.0.0.2/x " })).toEqual({
			url: "http://10.0.0.2/x",
		});
	});

	test.each([
		["short-secret", "Use at least 16 characters"],
		[" a-long-enough-secret", "Remove the spaces at the start or end"],
		["a-long-enough-secret ", "Remove the spaces at the start or end"],
	])("refuses the signing secret %p", (signingSecret, message) => {
		expect(secretProblems(signingSecret)).toEqual([message]);
	});
});

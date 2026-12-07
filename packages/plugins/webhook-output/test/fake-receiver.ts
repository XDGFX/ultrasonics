// An in-process receiver for the webhook output, on a free local port: it records every request
// and answers with the status a test sets. Code, so it lives outside `test/fixtures`.

export interface ReceivedRequest {
	method: string;
	path: string;
	/** The query string with its `?`, or `""`. */
	search: string;
	headers: Headers;
	/** The body's bytes exactly as they arrived. */
	body: Uint8Array;
}

export interface FakeReceiver {
	/** The receiver's origin, such as `http://127.0.0.1:54321`. */
	origin: string;
	requests: ReceivedRequest[];
	/** The status the next request is answered with; `"never"` leaves it unanswered. */
	answer: number | "never";
	/** The body every answer carries, so a test can show it is never quoted. */
	responseBody: string;
	stop(): Promise<void>;
}

export function startFakeReceiver(): FakeReceiver {
	const fake: FakeReceiver = {
		origin: "",
		requests: [],
		answer: 200,
		responseBody: "",
		stop: async () => {},
	};
	const server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		async fetch(raw) {
			const url = new URL(raw.url);
			fake.requests.push({
				method: raw.method,
				path: url.pathname,
				search: url.search,
				headers: raw.headers,
				body: new Uint8Array(await raw.arrayBuffer()),
			});
			const status = fake.answer;
			if (status === "never") return new Promise<Response>(() => {});
			const headers: Record<string, string> = {};
			if (status >= 300 && status < 400) headers.Location = `${url.origin}/elsewhere`;
			const body = status === 204 || status === 304 ? null : fake.responseBody;
			return new Response(body, { status, headers });
		},
	});
	fake.origin = server.url.origin;
	fake.stop = () => server.stop(true);
	return fake;
}

/** An origin nothing listens on: a fake, started and stopped. */
export async function unreachableOrigin(): Promise<string> {
	const fake = startFakeReceiver();
	await fake.stop();
	return fake.origin;
}

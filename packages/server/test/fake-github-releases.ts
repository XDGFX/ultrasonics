// An in-process GitHub release list: it answers the one request the update check makes, and keeps
// every request it receives so a test can read exactly what an install sent.
import recorded from "./fixtures/github-releases.json" with { type: "json" };

/** An entry of the recorded answer, whose time GitHub may also leave null. */
type ListedRelease = Omit<(typeof recorded)[number], "published_at"> & {
	published_at: string | null;
};

/** A request as the fake received it. */
export interface ReceivedRequest {
	method: string;
	/** The path and query. */
	path: string;
	headers: Record<string, string>;
	body: string;
}

export interface FakeGitHub {
	/** The real release list's path and query, on this fake's port. */
	releasesUrl: string;
	requests: ReceivedRequest[];
	/** The list the fake answers with: the recorded real answer until a test replaces it. */
	releases: unknown;
	/** Answers in place of the list, when set. */
	answer?: (request: ReceivedRequest) => Response;
	/** Holds every request unanswered until the returned release is called. */
	hold(): () => void;
	stop(): Promise<void>;
}

/** A release as GitHub lists it: the recorded answer's first entry, with what a case changes. */
export function release(tag: string, changes: Partial<ListedRelease> = {}): ListedRelease {
	const [first] = recorded;
	if (!first) throw new Error("The recorded release list is empty");
	const listed: ListedRelease = {
		...first,
		tag_name: tag,
		name: tag,
		html_url: `https://github.com/XDGFX/ultrasonics/releases/tag/${tag}`,
		prerelease: false,
		published_at: "2026-11-01T10:00:00Z",
	};
	return Object.assign(listed, changes);
}

/** Serves `realUrl`'s path on a local port. */
export function startFakeGitHub(realUrl: string): FakeGitHub {
	const real = new URL(realUrl);
	let held: Promise<void> | undefined;
	let stopped = false;
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const url = new URL(request.url);
			const received: ReceivedRequest = {
				method: request.method,
				path: url.pathname + url.search,
				headers: Object.fromEntries(request.headers),
				body: await request.text(),
			};
			fake.requests.push(received);
			await held;
			if (fake.answer) return fake.answer(received);
			if (url.pathname !== real.pathname) return new Response("Not Found", { status: 404 });
			return Response.json(fake.releases);
		},
	});
	const fake: FakeGitHub = {
		releasesUrl: new URL(real.pathname + real.search, server.url).href,
		requests: [],
		releases: recorded,
		hold() {
			const { promise, resolve } = Promise.withResolvers<void>();
			held = promise;
			return resolve;
		},
		async stop() {
			if (stopped) return;
			stopped = true;
			await server.stop(true);
		},
	};
	return fake;
}

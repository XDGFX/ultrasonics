import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";

const servers: Bun.Server<undefined>[] = [];
afterEach(() => {
	for (const server of servers.splice(0)) server.stop(true);
});

/** A server on a free loopback port that answers every request with `status`, recording its path. */
function answering(status: number) {
	const paths: string[] = [];
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch: (request) => {
			paths.push(new URL(request.url).pathname);
			return new Response(null, { status });
		},
	});
	servers.push(server);
	return { port: server.port, paths };
}

/** Runs the health check as the image's `HEALTHCHECK` does, and returns its exit code. */
async function healthcheck(
	port: number | undefined,
	env: Record<string, string> = {},
): Promise<number> {
	const check = Bun.spawn(["bun", join(import.meta.dir, "healthcheck.ts")], {
		env: { ...process.env, ...env, PORT: String(port) },
		stdout: "ignore",
		stderr: "ignore",
	});
	return check.exited;
}

test.each([
	[200, "bootstrapped mode's answer"],
	[401, "the session middleware's refusal in proxy mode"],
])("a server answering %i, %s, is healthy", async (status) => {
	const { port, paths } = answering(status);

	expect(await healthcheck(port)).toBe(0);
	expect(paths).toEqual(["/api/instance"]);
});

test.each(["HTTP_PROXY", "http_proxy"])(
	"the container's %s, set for plugins to reach their services, is not asked for the server",
	async (variable) => {
		const { port: closed } = answering(200);
		for (const server of servers.splice(0)) await server.stop(true);
		const { port } = answering(200);

		expect(await healthcheck(port, { [variable]: `http://127.0.0.1:${closed}` })).toBe(0);
	},
);

test("a server answering 500 is unhealthy", async () => {
	expect(await healthcheck(answering(500).port)).not.toBe(0);
});

test("a port nothing listens on is unhealthy", async () => {
	const { port } = answering(200);
	for (const server of servers.splice(0)) await server.stop(true);

	expect(await healthcheck(port)).not.toBe(0);
});

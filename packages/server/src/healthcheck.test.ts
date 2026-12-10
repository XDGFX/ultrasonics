import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";

const servers: Bun.Server<undefined>[] = [];
afterEach(() => {
	for (const server of servers.splice(0)) server.stop(true);
});

/** A loopback server, on a free port unless given one, answering every request with `status`. */
function answering(status: number, port = 0) {
	const paths: string[] = [];
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port,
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
	const { PORT: _, ...inherited } = process.env;
	const check = Bun.spawn(["bun", join(import.meta.dir, "healthcheck.ts")], {
		env: { ...inherited, ...env, ...(port === undefined ? {} : { PORT: String(port) }) },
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

test("with PORT unset, it asks port 5200", async () => {
	const { paths } = answering(200, 5200);

	expect(await healthcheck(undefined)).toBe(0);
	expect(paths).toEqual(["/api/instance"]);
});

test("a server answering 500 is unhealthy", async () => {
	expect(await healthcheck(answering(500).port)).not.toBe(0);
});

test("a port nothing listens on is unhealthy", async () => {
	const { port } = answering(200);
	for (const server of servers.splice(0)) await server.stop(true);

	expect(await healthcheck(port)).not.toBe(0);
});

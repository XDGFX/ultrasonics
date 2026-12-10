import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LISTENING } from "./boot.ts";

let dataDir: string | undefined;
afterEach(() => {
	if (dataDir) rmSync(dataDir, { recursive: true, force: true });
	dataDir = undefined;
});

/** The process's environment with none of ultrasonics' settings, as an empty compose file starts it. */
function unconfigured(): Record<string, string | undefined> {
	const { ENCRYPTION_KEY: _, AUTH_SOURCE: __, TRUSTED_PROXIES: ___, ...rest } = process.env;
	dataDir = mkdtempSync(join(tmpdir(), "ultrasonics-main-"));
	return { ...rest, DATA_DIR: dataDir, PORT: "0" };
}

/** Reads the process's stdout until a line contains `text`. */
async function waitFor(stdout: ReadableStream<Uint8Array>, text: string): Promise<void> {
	const decoder = new TextDecoder();
	let seen = "";
	for await (const chunk of stdout) {
		seen += decoder.decode(chunk, { stream: true });
		if (seen.includes(text)) return;
	}
	throw new Error(`the server exited without printing "${text}":\n${seen}`);
}

// Windows has no SIGTERM, and kill() can't send a child SIGINT either: it terminates outright.
// There the tray's Exit is the graceful stop.
test.skipIf(process.platform === "win32").each(["SIGTERM", "SIGINT"] as const)(
	"the server stops cleanly and exits 0 on %s",
	async (signal) => {
		const server = Bun.spawn(["bun", join(import.meta.dir, "main.ts")], {
			env: unconfigured(),
			stdout: "pipe",
			stderr: "inherit",
		});
		await waitFor(server.stdout, LISTENING);

		server.kill(signal);

		expect(await server.exited).toBe(0);
	},
);

test("a refusal prints the problems list and nothing before it", async () => {
	const server = Bun.spawn(["bun", join(import.meta.dir, "main.ts")], {
		env: { ...unconfigured(), ENCRYPTION_KEY: "short" },
		stdout: "ignore",
		stderr: "pipe",
	});

	const refusal = await new Response(server.stderr).text();

	expect(await server.exited).toBe(1);
	expect(refusal).toStartWith(
		"ultrasonics cannot start until these are fixed:\n\nENCRYPTION_KEY\n",
	);
});

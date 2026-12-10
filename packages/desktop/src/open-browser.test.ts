import { expect, test } from "bun:test";
import type { Logger } from "@ultrasonics/server";
import { openBrowser, openerFor, type Spawn } from "./open-browser.ts";

const URL_TO_OPEN = "http://127.0.0.1:5200/";

function recordingLogger() {
	const warnings: string[] = [];
	const logger: Logger = {
		debug: () => {},
		info: () => {},
		warn: (message) => void warnings.push(message),
		error: () => {},
	};
	return { warnings, logger };
}

test.each([
	["win32", ["rundll32", "url.dll,FileProtocolHandler", URL_TO_OPEN]],
	["darwin", ["open", URL_TO_OPEN]],
	["linux", ["xdg-open", URL_TO_OPEN]],
] as const)("on %s the browser opens with %p", (platform, command) => {
	expect(openerFor(platform, URL_TO_OPEN)).toEqual([...command]);
	const spawned: string[][] = [];
	const { logger } = recordingLogger();
	openBrowser(URL_TO_OPEN, {
		platform,
		logger,
		spawn: (run) => {
			spawned.push(run);
			return { exited: Promise.resolve(0) };
		},
	});
	expect(spawned).toEqual([[...command]]);
});

const failures: [string, Spawn][] = [
	[
		"is missing",
		() => {
			throw new Error("Executable not found in $PATH: xdg-open");
		},
	],
	["exits non-zero", () => ({ exited: Promise.resolve(3) })],
	["fails to run", () => ({ exited: Promise.reject(new Error("killed")) })],
];

test.each(failures)(
	"an opener that %s is logged with the address, and nothing throws",
	async (_, spawn) => {
		const { warnings, logger } = recordingLogger();
		openBrowser(URL_TO_OPEN, { platform: "linux", spawn, logger });
		await Bun.sleep(0);
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain(URL_TO_OPEN);
	},
);

test("an opener that succeeds logs nothing", async () => {
	const { warnings, logger } = recordingLogger();
	openBrowser(URL_TO_OPEN, {
		platform: "linux",
		spawn: () => ({ exited: Promise.resolve(0) }),
		logger,
	});
	await Bun.sleep(0);
	expect(warnings).toEqual([]);
});

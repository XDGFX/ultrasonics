import { expect, mock, test } from "bun:test";
import type { BootResult } from "./boot.ts";
import { gracefulStop } from "./graceful-stop.ts";
import { recordingLogger } from "./test-support.ts";

/** A booted server whose stop is `stop`; nothing else of it is read. */
function booted(stop: () => Promise<void>): Promise<BootResult> {
	return Promise.resolve({ ok: true, server: {} as Bun.Server<undefined>, stop });
}

test("stops the server once and exits 0, however many stop paths call it", async () => {
	const stopServer = mock(() => Bun.sleep(10));
	const exit = mock((_code: number) => {});
	const stop = gracefulStop({ booting: booted(stopServer), logger: recordingLogger(), exit });

	await Promise.all([stop("SIGTERM"), stop("SIGINT"), stop("SIGTERM")]);

	expect(stopServer).toHaveBeenCalledTimes(1);
	expect(exit.mock.calls).toEqual([[0]]);
});

test("exits 1 and logs the error when stopping throws", async () => {
	const failure = new Error("the drain broke");
	const logger = recordingLogger();
	const exit = mock((_code: number) => {});
	const stop = gracefulStop({
		booting: booted(() => Promise.reject(failure)),
		logger,
		exit,
	});

	await stop("SIGTERM");

	expect(exit.mock.calls).toEqual([[1]]);
	expect(logger.lines.filter((line) => line.startsWith("error: "))).toHaveLength(1);
});

test("a stop before boot settles waits for it, then stops what it booted", async () => {
	const stopServer = mock(() => Promise.resolve());
	let finishBoot: (result: BootResult) => void = () => {};
	const booting = new Promise<BootResult>((resolve) => {
		finishBoot = resolve;
	});
	const exit = mock((_code: number) => {});
	const stopping = gracefulStop({ booting, logger: recordingLogger(), exit })("SIGINT");

	finishBoot(await booted(stopServer));
	await stopping;

	expect(stopServer).toHaveBeenCalledTimes(1);
	expect(exit.mock.calls).toEqual([[0]]);
});

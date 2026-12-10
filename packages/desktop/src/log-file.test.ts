import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOG_ROLL_BYTES, logFile } from "./log-file.ts";

let folders: string[] = [];
afterEach(() => {
	for (const folder of folders) rmSync(folder, { recursive: true, force: true });
	folders = [];
});

/** A log path in a folder that doesn't exist yet. */
function logPath(): string {
	const folder = mkdtempSync(join(tmpdir(), "ultrasonics-log-file-"));
	folders.push(folder);
	return join(folder, "logs", "ultrasonics.log");
}

const NOW = new Date("2026-12-10T09:30:00.000Z");

test("each line is the ISO timestamp, the level and the message, appended", () => {
	const path = logPath();
	logFile(path, { env: {}, now: () => NOW }).info("first");
	const logger = logFile(path, { env: {}, now: () => NOW });
	logger.warn("second");
	logger.error("third");
	expect(readFileSync(path, "utf8")).toBe(
		[
			"2026-12-10T09:30:00.000Z info first",
			"2026-12-10T09:30:00.000Z warn second",
			"2026-12-10T09:30:00.000Z error third",
			"",
		].join("\n"),
	);
});

test("an error's stack follows its message", () => {
	const path = logPath();
	const error = new Error("disk full");
	logFile(path, { env: {}, now: () => NOW }).error("ultrasonics failed to stop cleanly:", error);
	expect(readFileSync(path, "utf8")).toBe(
		`2026-12-10T09:30:00.000Z error ultrasonics failed to stop cleanly: ${error.stack}\n`,
	);
});

test.each([
	[{ LOG_LEVEL: "debug" }, true],
	[{}, false],
	[{ LOG_LEVEL: "verbose" }, false],
])("with %p a debug line is written: %p", (env, written) => {
	const path = logPath();
	const logger = logFile(path, { env, now: () => NOW });
	logger.debug("detail");
	logger.info("done");
	expect(readFileSync(path, "utf8").includes("debug detail")).toBe(written);
});

test("a file that has reached the roll size moves to .1, replacing the older one", () => {
	const path = logPath();
	logFile(path, { env: {} }).info("make the folder");
	writeFileSync(`${path}.1`, "the oldest file");
	writeFileSync(path, "x".repeat(LOG_ROLL_BYTES));
	logFile(path, { env: {}, now: () => NOW }).info("after the roll");
	expect(statSync(`${path}.1`).size).toBe(LOG_ROLL_BYTES);
	expect(readFileSync(path, "utf8")).toBe("2026-12-10T09:30:00.000Z info after the roll\n");
});

test("a file just under the roll size is appended to", () => {
	const path = logPath();
	logFile(path, { env: {} }).info("make the folder");
	writeFileSync(path, "x".repeat(LOG_ROLL_BYTES - 1));
	logFile(path, { env: {}, now: () => NOW }).info("still here");
	expect(statSync(path).size).toBeGreaterThan(LOG_ROLL_BYTES);
	expect(() => statSync(`${path}.1`)).toThrow();
});

test("the roll counts what this logger wrote", () => {
	const path = logPath();
	logFile(path, { env: {} }).info("make the folder");
	writeFileSync(path, "x".repeat(LOG_ROLL_BYTES - 1));
	const logger = logFile(path, { env: {}, now: () => NOW });
	logger.info("crosses the line");
	logger.info("next file");
	expect(readFileSync(path, "utf8")).toBe("2026-12-10T09:30:00.000Z info next file\n");
});

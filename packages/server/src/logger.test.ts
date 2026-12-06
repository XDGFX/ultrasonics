import { expect, test } from "bun:test";
import { consoleLogger } from "./logger.ts";

/** A console that keeps what it is given, by level. */
function recordingConsole() {
	const printed: string[] = [];
	const level = (name: string) => (message: string) => void printed.push(`${name}: ${message}`);
	return {
		printed,
		debug: level("debug"),
		info: level("info"),
		warn: level("warn"),
		error: level("error"),
	};
}

function printedWith(env: Record<string, string | undefined>): string[] {
	const out = recordingConsole();
	const logger = consoleLogger(env, out);
	logger.debug("a");
	logger.info("b");
	logger.warn("c");
	logger.error("d");
	return out.printed;
}

test("a debug line is printed with LOG_LEVEL=debug", () => {
	expect(printedWith({ LOG_LEVEL: "debug" })).toEqual([
		"debug: a",
		"info: b",
		"warn: c",
		"error: d",
	]);
});

test.each([undefined, "", "info", "verbose"])(
	"a debug line is not printed with LOG_LEVEL=%p, and the other levels are",
	(level) => {
		expect(printedWith({ LOG_LEVEL: level })).toEqual(["info: b", "warn: c", "error: d"]);
	},
);

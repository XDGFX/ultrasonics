import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import { dirname } from "node:path";
import type { Logger } from "@ultrasonics/server";

/** How big the log grows before it is rolled to `<name>.1`, replacing the one before. */
export const LOG_ROLL_BYTES = 10 * 1024 * 1024;

export interface LogFileOptions {
	env: Record<string, string | undefined>;
	/** The clock each line's timestamp is read from. */
	now?: () => Date;
}

function sizeOf(path: string): number {
	try {
		return statSync(path).size;
	} catch {
		return 0;
	}
}

function describe(error: unknown): string {
	return error instanceof Error
		? (error.stack ?? `${error.name}: ${error.message}`)
		: String(error);
}

/**
 * A `Logger` that appends to `path`, one ISO timestamp, level and message to a line, keeping one
 * rolled file. Writes are synchronous, so a line logged just before `process.exit` is on disk.
 * Debug lines are written only with `LOG_LEVEL=debug`, as the console logger does.
 */
export function logFile(path: string, { env, now = () => new Date() }: LogFileOptions): Logger {
	mkdirSync(dirname(path), { recursive: true });
	let size = sizeOf(path);
	const debugging = env.LOG_LEVEL?.trim() === "debug";
	const write = (level: string, message: string) => {
		if (size >= LOG_ROLL_BYTES) {
			renameSync(path, `${path}.1`);
			size = 0;
		}
		const line = `${now().toISOString()} ${level} ${message}\n`;
		appendFileSync(path, line);
		size += Buffer.byteLength(line);
	};
	return {
		debug: (message) => {
			if (debugging) write("debug", message);
		},
		info: (message) => write("info", message),
		warn: (message) => write("warn", message),
		error: (message, error) =>
			write("error", error === undefined ? message : `${message} ${describe(error)}`),
	};
}

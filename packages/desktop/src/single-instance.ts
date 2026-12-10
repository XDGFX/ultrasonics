import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { z } from "zod";

/** How long a running instance has to answer, the image healthcheck's rule. */
export const ANSWER_TIMEOUT_MS = 2_000;

/** What a listening instance writes to `<data folder>/ultrasonics.lock`. */
export const Lock = z.object({ pid: z.number().int(), url: z.url() });
export type Lock = z.infer<typeof Lock>;

export interface InstanceCheck {
	/** Whether a process with this id is running. */
	isAlive(pid: number): boolean;
	fetch(url: string, init: { signal: AbortSignal }): Promise<Response>;
}

function readLock(path: string): Lock | undefined {
	try {
		return Lock.parse(JSON.parse(readFileSync(path, "utf8")));
	} catch {
		return undefined;
	}
}

export function writeLock(path: string, lock: Lock): void {
	writeFileSync(path, `${JSON.stringify(lock)}\n`);
}

export function removeLock(path: string): void {
	rmSync(path, { force: true });
}

/**
 * The URL of the instance the lock file names, if its process is alive and its server answers
 * below 500. Anything else means the file is stale, and the next listening start overwrites it.
 * It is never deleted here, since a start racing this one may have just written it.
 */
export async function runningInstance(
	path: string,
	check: InstanceCheck,
): Promise<string | undefined> {
	const lock = readLock(path);
	if (!lock || !check.isAlive(lock.pid)) return undefined;
	try {
		const response = await check.fetch(new URL("api/instance", lock.url).href, {
			signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
		});
		return response.status < 500 ? lock.url : undefined;
	} catch {
		return undefined;
	}
}

import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type InstanceCheck, runningInstance, writeLock } from "./single-instance.ts";

let folders: string[] = [];
afterEach(() => {
	for (const folder of folders) rmSync(folder, { recursive: true, force: true });
	folders = [];
});

function lockPath(): string {
	const folder = mkdtempSync(join(tmpdir(), "ultrasonics-lock-"));
	folders.push(folder);
	return join(folder, "ultrasonics.lock");
}

const LOCK_URL = "http://127.0.0.1:5200/";

/** A check where `alive` pids are running and the server answers `answer`. */
function check(alive: number[], answer: () => Promise<Response>) {
	const asked: string[] = [];
	const instanceCheck: InstanceCheck = {
		isAlive: (pid) => alive.includes(pid),
		fetch: (url) => {
			asked.push(url);
			return answer();
		},
	};
	return { asked, instanceCheck };
}

const answers = (status: number) => () => Promise.resolve(new Response(null, { status }));

test("no lock file: nothing is running, and nothing is asked", async () => {
	const { asked, instanceCheck } = check([42], answers(200));
	expect(await runningInstance(lockPath(), instanceCheck)).toBeUndefined();
	expect(asked).toEqual([]);
});

test("an unreadable lock file is stale", async () => {
	const path = lockPath();
	writeFileSync(path, "not json");
	expect(await runningInstance(path, check([42], answers(200)).instanceCheck)).toBeUndefined();
});

test("a lock whose process is gone is stale, and nothing is asked", async () => {
	const path = lockPath();
	writeLock(path, { pid: 42, url: LOCK_URL });
	const { asked, instanceCheck } = check([7], answers(200));
	expect(await runningInstance(path, instanceCheck)).toBeUndefined();
	expect(asked).toEqual([]);
});

test("a lock whose server doesn't answer is stale", async () => {
	const path = lockPath();
	writeLock(path, { pid: 42, url: LOCK_URL });
	const refused = () => Promise.reject(new TypeError("connection refused"));
	expect(await runningInstance(path, check([42], refused).instanceCheck)).toBeUndefined();
});

test("a lock whose server answers 500 is stale", async () => {
	const path = lockPath();
	writeLock(path, { pid: 42, url: LOCK_URL });
	expect(await runningInstance(path, check([42], answers(500)).instanceCheck)).toBeUndefined();
});

test.each([200, 401, 499])(
	"a live process whose server answers %p is running, at the lock's URL",
	async (status) => {
		const path = lockPath();
		writeLock(path, { pid: 42, url: LOCK_URL });
		const { asked, instanceCheck } = check([42], answers(status));
		expect(await runningInstance(path, instanceCheck)).toBe(LOCK_URL);
		expect(asked).toEqual([`${LOCK_URL}api/instance`]);
	},
);

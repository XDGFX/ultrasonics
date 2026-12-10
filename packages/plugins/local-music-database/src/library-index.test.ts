import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Log } from "@ultrasonics/plugin-sdk";
import { DAMAGED_SUFFIX, INDEX_FILE, LibraryIndex } from "./library-index.ts";

let configDir: string | undefined;
let index: LibraryIndex | undefined;
afterEach(() => {
	index?.close();
	index = undefined;
	if (configDir) rmSync(configDir, { recursive: true, force: true });
	configDir = undefined;
});

function open(dir: string): { warnings: string[] } {
	const warnings: string[] = [];
	const ignore = () => {};
	const log: Log = { debug: ignore, info: ignore, warn: (m) => warnings.push(m), error: ignore };
	index = LibraryIndex.open(dir, "/music", log);
	return { warnings };
}

const DAMAGED = "not a database, just some text ".repeat(200);

describe("a damaged index", () => {
	test("is kept beside the new one, its journal with it, replacing an older damaged copy", () => {
		configDir = mkdtempSync(join(tmpdir(), "ultrasonics-library-index-"));
		const path = join(configDir, INDEX_FILE);
		const kept = `${path}${DAMAGED_SUFFIX}`;
		for (const suffix of ["", "-wal", "-shm"]) {
			writeFileSync(`${kept}${suffix}`, `older${suffix}`);
			writeFileSync(`${path}${suffix}`, `${DAMAGED}${suffix}`);
		}

		const { warnings } = open(configDir);

		expect(warnings).toEqual([
			`The music index ${path} was damaged, so it was kept as ${kept} and is being rebuilt.`,
		]);
		expect(readFileSync(kept, "utf8")).toBe(DAMAGED);
		// SQLite may reset or delete a journal while finding the file damaged, so all that's certain
		// is that the older copy's journal is gone.
		for (const suffix of ["-wal", "-shm"]) {
			const journal = `${kept}${suffix}`;
			if (existsSync(journal)) expect(readFileSync(journal, "utf8")).not.toBe(`older${suffix}`);
		}
		expect(index?.stamps()).toEqual(new Map());
	});

	test("with no journal of its own leaves no older damaged journal beside it", () => {
		configDir = mkdtempSync(join(tmpdir(), "ultrasonics-library-index-"));
		const path = join(configDir, INDEX_FILE);
		const kept = `${path}${DAMAGED_SUFFIX}`;
		writeFileSync(`${kept}-wal`, "older-wal");
		writeFileSync(path, DAMAGED);

		open(configDir);

		expect(readFileSync(kept, "utf8")).toBe(DAMAGED);
		expect(existsSync(`${kept}-wal`)).toBe(false);
	});
});

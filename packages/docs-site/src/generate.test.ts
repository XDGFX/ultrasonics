import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generate } from "./generate.ts";

const repoRoot = join(import.meta.dir, "../../..");

let pagesDir: string;

beforeEach(async () => {
	pagesDir = await mkdtemp(join(tmpdir(), "docs-site-pages-"));
});

afterEach(async () => {
	await rm(pagesDir, { recursive: true, force: true });
});

describe("generate", () => {
	test.each([
		["mark.svg", "packages/web/public/mark.svg"],
		["static.png", "packages/web/public/static.png"],
		["logo-dark.svg", "docs/assets/logo-dark.svg"],
	])("publishes %s as a copy of the repository's %s", async (published, source) => {
		await generate({ repoRoot, pagesDir });

		const copy = await readFile(join(pagesDir, "public", published));
		expect(copy.equals(await readFile(join(repoRoot, source)))).toBe(true);
	});

	test("writes the plugins index, the one page of the tree that is never hand-written", async () => {
		await generate({ repoRoot, pagesDir });

		expect(await Bun.file(join(pagesDir, "plugins/index.md")).exists()).toBe(true);
	});
});

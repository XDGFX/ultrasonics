import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { officialPlugins } from "@ultrasonics/registry";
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

	test("writes a page for every official plugin, or names each plugin and what its README lacks", async () => {
		await generate({ repoRoot, pagesDir });

		for (const name of Object.keys(officialPlugins)) {
			expect(await Bun.file(join(pagesDir, `plugins/${name}.md`)).exists()).toBe(true);
		}
	});

	test("writes the plugins index, the one page of the tree that is never hand-written", async () => {
		await generate({ repoRoot, pagesDir });

		expect(await Bun.file(join(pagesDir, "plugins/index.md")).exists()).toBe(true);
	});

	test.each(["public", "plugins"])(
		"leaves nothing in %s that an earlier run wrote and this one doesn't",
		async (generatedDir) => {
			const leftOver = join(pagesDir, generatedDir, "no-longer-generated.md");
			await mkdir(join(pagesDir, generatedDir), { recursive: true });
			await writeFile(leftOver, "");

			await generate({ repoRoot, pagesDir });

			expect(await Bun.file(leftOver).exists()).toBe(false);
		},
	);
});

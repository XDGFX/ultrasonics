// Writes everything under `pages/` that is built rather than hand-written: `bun src/generate.ts`.
import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

// Each is published under its own file name, from the one copy the repository keeps.
const publishedAssets = [
	"packages/web/public/mark.svg",
	"packages/web/public/static.png",
	"docs/assets/logo-dark.svg",
];

// `pages/plugins/` is git-ignored, so even its stub index has to be written here.
const pluginsIndex = `# plugins

This page is being written.
`;

export async function generate(options: { repoRoot: string; pagesDir: string }): Promise<void> {
	const publicDir = join(options.pagesDir, "public");
	const pluginsDir = join(options.pagesDir, "plugins");
	// Both are wholly generated, so each run starts them empty and nothing stale is built.
	for (const generatedDir of [publicDir, pluginsDir]) {
		await rm(generatedDir, { recursive: true, force: true });
		await mkdir(generatedDir, { recursive: true });
	}

	for (const asset of publishedAssets) {
		await copyFile(join(options.repoRoot, asset), join(publicDir, basename(asset)));
	}

	await writeFile(join(pluginsDir, "index.md"), pluginsIndex);
}

if (import.meta.main) {
	const packageDir = join(import.meta.dir, "..");
	await generate({ repoRoot: join(packageDir, "../.."), pagesDir: join(packageDir, "pages") });
}

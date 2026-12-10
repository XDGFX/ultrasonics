// Writes everything under `pages/` that is built rather than hand-written: `bun src/generate.ts`.
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	Component,
	type JSONSchema,
	type Plugin,
	type PluginRegistry,
	toFormSchema,
} from "@ultrasonics/plugin-sdk";
import { officialPlugins } from "@ultrasonics/registry";
import type { z } from "zod";
import { type Direction, readLiveChecks } from "./live-checks.ts";
import { directionOf, type PluginDoc, pluginPage } from "./plugin-page.ts";
import { pluginsIndex } from "./plugins-index.ts";
import { readmeProblems, splitReadme } from "./readme.ts";
import { DIRECTIONS_FILE } from "./sidebar.ts";

// Each is published under its own file name, from the one copy the repository keeps.
const publishedAssets = [
	"packages/web/public/mark.svg",
	"packages/web/public/static.png",
	"docs/assets/logo-dark.svg",
];

export interface GenerateOptions {
	repoRoot: string;
	pagesDir: string;
	/** The plugins to document; the official ones unless a test passes its own. */
	registry?: PluginRegistry;
	/** The live-checks file; the repository's own unless a test passes a fixture. */
	liveChecks?: string;
	warn?: (message: string) => void;
}

/** The directory of the package holding `moduleUrl`: the nearest one up with a `package.json`. */
function packageDirOf(moduleUrl: string): string {
	let dir = dirname(fileURLToPath(moduleUrl));
	while (!existsSync(join(dir, "package.json"))) {
		const parent = dirname(dir);
		if (parent === dir) throw new Error(`No package.json above ${moduleUrl}`);
		dir = parent;
	}
	return dir;
}

async function readIfThere(file: string): Promise<string | undefined> {
	try {
		return await readFile(file, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
}

/**
 * Loads one plugin and builds what its page needs, or says what stops it: a README that breaks the
 * rules, or a schema the settings form can't render, named by its path.
 */
async function docOf(
	entry: PluginRegistry[string],
): Promise<{ doc?: PluginDoc; problems: string[] }> {
	const plugin: Plugin = (await entry.load()).default;
	const readme = await readIfThere(join(packageDirOf(entry.path), "README.md"));
	const problems = readmeProblems(plugin, readme);

	const convert = (schema: z.ZodType, where: string, options: { auth?: boolean } = {}) => {
		const result = toFormSchema(schema, options);
		if (result.ok) return result.jsonSchema;
		for (const issue of result.issues) {
			problems.push(`${plugin.name}: ${where}, at ${JSON.stringify(issue.path)}: ${issue.message}`);
		}
		return undefined;
	};
	const instance: PluginDoc["forms"]["instance"] = {};
	for (const component of Component.options) {
		const schema = plugin.instanceSettings[component];
		const form = schema && convert(schema, `${directionOf[component]} settings`);
		if (form) instance[component] = form;
	}
	const persistent = plugin.persistentSettings
		? convert(plugin.persistentSettings, "plugin settings")
		: undefined;
	const auth: JSONSchema | undefined =
		plugin.auth?.flow === "token"
			? convert(plugin.auth.fields, "connection fields", { auth: true })
			: undefined;

	if (problems.length > 0 || readme === undefined) return { problems };
	return {
		problems,
		doc: {
			plugin,
			...splitReadme(readme),
			forms: { instance, ...(persistent ? { persistent } : {}), ...(auth ? { auth } : {}) },
		},
	};
}

export async function generate(options: GenerateOptions): Promise<void> {
	const registry = options.registry ?? officialPlugins;
	const warn = options.warn ?? ((message: string) => console.warn(message));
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

	const docs: PluginDoc[] = [];
	const problems: string[] = [];
	for (const entry of Object.values(registry)) {
		const result = await docOf(entry);
		problems.push(...result.problems);
		if (result.doc) docs.push(result.doc);
	}
	if (problems.length > 0) {
		throw new Error(`The plugin pages can't be built:\n${problems.join("\n")}`);
	}

	const components = new Map<string, readonly Direction[]>(
		docs.map(({ plugin }) => [plugin.name, plugin.components.map((c) => directionOf[c])]),
	);
	const labelOf = await readLiveChecks(
		options.liveChecks ?? join(options.repoRoot, "docs/reference/live-checks.md"),
		components,
		warn,
	);

	for (const doc of docs) {
		await writeFile(join(pluginsDir, `${doc.plugin.name}.md`), pluginPage(doc, labelOf));
	}
	await writeFile(join(pluginsDir, "index.md"), pluginsIndex(docs, labelOf));
	await writeFile(
		join(pluginsDir, DIRECTIONS_FILE),
		`${JSON.stringify(Object.fromEntries(components), null, "\t")}\n`,
	);
}

if (import.meta.main) {
	const packageDir = join(import.meta.dir, "..");
	await generate({ repoRoot: join(packageDir, "../.."), pagesDir: join(packageDir, "pages") });
}

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { PluginRegistry } from "@ultrasonics/plugin-sdk";
import {
	COMPILED_REGISTRY_MODULE,
	pluginEntryPoint,
	writeCompiledRegistry,
} from "./compiled-registry.ts";
import { officialPlugins } from "./index.ts";

// Real, because macOS's temporary folder is a symlink and import.meta.url names the target.
const folder = realpathSync.native(mkdtempSync(join(tmpdir(), "ultrasonics-compiled-registry-")));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const entryPoints = writeCompiledRegistry(folder);
const { compiledPlugins } = (await import(
	pathToFileURL(join(folder, COMPILED_REGISTRY_MODULE)).href
)) as { compiledPlugins: PluginRegistry };
const names = Object.keys(officialPlugins);

test("the compiled form lists exactly the source form's plugins", () => {
	expect(Object.keys(compiledPlugins)).toEqual(names);
});

test("there is an entry point for each plugin, and no other, and the build is given each", () => {
	const written = readdirSync(join(folder, "plugins")).map((file) => `plugins/${file}`);

	expect(written.toSorted()).toEqual(names.map(pluginEntryPoint).toSorted());
	expect(entryPoints.toSorted()).toEqual(written.toSorted());
});

test("each entry's path names its entry point's built .js file, and load() imports that plugin", async () => {
	for (const name of names) {
		const entry = compiledPlugins[name];
		const source = officialPlugins[name as keyof typeof officialPlugins];

		expect(entry?.path).toBe(pathToFileURL(join(folder, "plugins", `${name}.js`)).href);
		expect((await entry?.load())?.default).toBe((await source.load()).default);
	}
});

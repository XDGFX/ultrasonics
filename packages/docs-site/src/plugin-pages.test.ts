import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
	defineAuth,
	type Plugin,
	type PluginRegistry,
	type SettingsSchema,
	withMeta,
} from "@ultrasonics/plugin-sdk";
import { z } from "zod";
import { generate } from "./generate.ts";
import { literal } from "./plugin-page.ts";
import { kindName, noSettings, presenceName, secretNote } from "./settings-reference.ts";
import { pluginSidebar } from "./sidebar.ts";

const repoRoot = join(import.meta.dir, "../../..");
const liveChecksFixture = join(import.meta.dir, "../test/fixtures/live-checks/outcomes.md");

// Every section a fixture plugin can need, so only the test that drops it lacks one.
const readme = await readFile(
	join(import.meta.dir, "../test/fixtures/readmes/complete.md"),
	"utf8",
);

let workDir: string;
let pagesDir: string;

beforeEach(async () => {
	workDir = await mkdtemp(join(tmpdir(), "docs-site-plugins-"));
	pagesDir = join(workDir, "pages");
});

afterEach(async () => {
	await rm(workDir, { recursive: true, force: true });
});

/** A plugin package on disk, as the registry points at one: its README beside its package.json. */
async function registryOf(plugins: Plugin[], readmes: Record<string, string | undefined> = {}) {
	const registry: PluginRegistry = {};
	for (const plugin of plugins) {
		const packageDir = join(workDir, "packages", plugin.name);
		await mkdir(join(packageDir, "src"), { recursive: true });
		await writeFile(join(packageDir, "package.json"), "{}");
		const text = plugin.name in readmes ? readmes[plugin.name] : readme;
		if (text !== undefined) await writeFile(join(packageDir, "README.md"), text);
		registry[plugin.name] = {
			path: pathToFileURL(join(packageDir, "src/index.ts")).href,
			load: async () => ({ default: plugin }),
		};
	}
	return registry;
}

function examplePlugin(
	settings: {
		inputs?: SettingsSchema;
		outputs?: SettingsSchema;
		persistentSettings?: SettingsSchema;
		auth?: Plugin["auth"];
	} = {},
	name = "example",
): Plugin {
	return {
		name,
		description: `Reads and writes ${name} playlists`,
		version: "1.2.3",
		mode: ["playlists"],
		components: ["inputs", "outputs"],
		instanceSettings: {
			inputs: settings.inputs ?? z.object({}),
			outputs: settings.outputs ?? z.object({}),
		},
		run: {
			inputs: async () => ({ playlists: [] }),
			outputs: async () => ({ playlists: [] }),
		},
		auth: settings.auth,
		persistentSettings: settings.persistentSettings,
	};
}

/** The fixture table names `plex` and `spotify`, so both are always registered. */
async function pageOf(plugin: Plugin) {
	const others = ["plex", "spotify"].filter((name) => name !== plugin.name);
	await generate({
		repoRoot,
		pagesDir,
		registry: await registryOf([plugin, ...others.map((name) => examplePlugin({}, name))]),
		liveChecks: liveChecksFixture,
	});
	return readFile(join(pagesDir, "plugins", `${plugin.name}.md`), "utf8");
}

/** The text under a heading, up to the next heading of the same level or higher. */
function sectionOf(page: string, heading: string): string {
	const level = heading.indexOf(" ");
	const lines = page.split("\n");
	const start = lines.indexOf(heading);
	if (start === -1) throw new Error(`No "${heading}" in:\n${page}`);
	const end = lines.findIndex(
		(line, index) => index > start && /^#+ /.test(line) && line.indexOf(" ") <= level,
	);
	return lines.slice(start + 1, end === -1 ? undefined : end).join("\n");
}

/** Each body row of the first table in `text`, as its cells. */
function rowsOf(text: string): string[][] {
	const lines = text.split("\n");
	const header = lines.findIndex((line) => line.startsWith("|"));
	const rows: string[][] = [];
	for (const line of lines.slice(header + 2)) {
		if (!line.startsWith("|")) break;
		rows.push(
			line
				.slice(1, -1)
				.split(/(?<!\\)\|/)
				.map((cell) => cell.trim()),
		);
	}
	return rows;
}

const rowFor = (rows: string[][], title: string) => rows.find((row) => row[0] === title);

describe("a plugin's settings reference", () => {
	test("gives each leaf kind as the form takes it", async () => {
		const inputs = z.object({
			name: z.string(),
			count: z.number(),
			limit: z.number().int(),
			shuffle: z.boolean(),
			existing: z.enum(["append", "update"]),
		});

		const rows = rowsOf(sectionOf(await pageOf(examplePlugin({ inputs })), "### input"));

		expect(rows.map((row) => [row[0], row[1]])).toEqual([
			["name", kindName.text],
			["count", kindName.number],
			["limit", kindName.integer],
			["shuffle", kindName.boolean],
			["existing", `${kindName.enum} \`append\`, \`update\``],
		]);
	});

	test("titles each field as the form does, falling back to its key", async () => {
		const inputs = z.object({
			name: withMeta(z.string(), { title: "playlist name", description: "What to call it." }),
			limit: z.number(),
		});

		const rows = rowsOf(sectionOf(await pageOf(examplePlugin({ inputs })), "### input"));

		expect(rowFor(rows, "playlist name")?.[3]).toBe("What to call it.");
		expect(rowFor(rows, "limit")).toBeDefined();
	});

	test("says whether each field is required, optional or defaulted, and to what", async () => {
		const inputs = z.object({
			needed: z.string(),
			maybe: z.string().optional(),
			named: z.string().default("liked songs"),
			verify: z.boolean().default(true),
		});

		const rows = rowsOf(sectionOf(await pageOf(examplePlugin({ inputs })), "### input"));

		expect(rows.map((row) => row[2])).toEqual([
			presenceName.required,
			presenceName.optional,
			presenceName.defaulted("`liked songs`"),
			presenceName.defaulted("on"),
		]);
	});

	test("keeps the settings out of VitePress's templating, so a `{{` default shows as written", async () => {
		const inputs = z.object({ template: z.string().default("{{name}}") });

		const settings = sectionOf(await pageOf(examplePlugin({ inputs })), "## Settings").trim();

		expect(settings.startsWith(literal.open)).toBe(true);
		expect(settings.endsWith(literal.close)).toBe(true);
	});

	test("puts a field's warning in a warning block after its table", async () => {
		const outputs = z.object({
			existing: withMeta(z.enum(["append", "update"]), {
				title: "existing playlists",
				warning: "Update removes tracks.",
			}),
		});

		const section = sectionOf(await pageOf(examplePlugin({ outputs })), "### output");

		expect(section).toMatch(/::: warning existing playlists\nUpdate removes tracks\.\n:::/);
	});

	test("marks a token flow's secret field, and documents its fields as the connect wizard asks", async () => {
		const auth = defineAuth({
			service: "plex",
			flow: "token",
			fields: z.object({
				serverUrl: withMeta(z.string(), { title: "server url" }),
				token: withMeta(z.string(), { title: "token", secret: true }),
			}),
		});

		const rows = rowsOf(sectionOf(await pageOf(examplePlugin({ auth })), "### connection"));

		expect(rowFor(rows, "server url")?.[3]).not.toContain(secretNote);
		expect(rowFor(rows, "token")?.[3]).toContain(secretNote);
	});

	test("documents no fields for a sign-in flow, whose token the user never types", async () => {
		const auth = defineAuth({ service: "spotify", flow: "oauth2-pkce", scopes: ["a"] });

		const page = await pageOf(examplePlugin({ auth }));

		expect(page).not.toContain("### connection");
	});

	test("documents persistent settings in their own section", async () => {
		const persistentSettings = z.object({
			folder: withMeta(z.string(), { title: "music folder" }),
		});

		const rows = rowsOf(
			sectionOf(await pageOf(examplePlugin({ persistentSettings })), "### plugin"),
		);

		expect(rowFor(rows, "music folder")).toBeDefined();
	});

	test("gives a discriminated union one subsection per variant, headed by its title", async () => {
		const inputs = z.discriminatedUnion("source", [
			withMeta(z.object({ source: z.literal("all"), exclude: z.string().optional() }), {
				title: "all my playlists",
				description: "Every playlist you own.",
				warning: "Followed playlists can't be read.",
			}),
			withMeta(z.object({ source: z.literal("liked"), name: z.string() }), {
				title: "liked songs",
				description: "Your Liked Songs, as one playlist.",
			}),
		]);

		const section = sectionOf(await pageOf(examplePlugin({ inputs })), "### input");

		const all = sectionOf(section, "#### all my playlists");
		expect(all).toContain("Every playlist you own.");
		expect(all).toContain("::: warning\nFollowed playlists can't be read.\n:::");
		expect(rowsOf(all).map((row) => row[0])).toEqual(["exclude"]);
		const liked = sectionOf(section, "#### liked songs");
		expect(liked).toContain("Your Liked Songs, as one playlist.");
		expect(rowsOf(liked).map((row) => row[0])).toEqual(["name"]);
	});

	test("says a plugin with no settings has none", async () => {
		const page = await pageOf(examplePlugin());

		expect(sectionOf(page, "## Settings").trim()).toBe(noSettings);
	});

	test("fails generate on a schema the form can't render, naming the plugin and the path", async () => {
		const inputs = z.object({ tags: z.array(z.string()) });

		const generating = pageOf(examplePlugin({ inputs }));

		await expect(generating).rejects.toThrow(/example.*\["tags"\]/);
	});
});

describe("a plugin's page", () => {
	test("runs title, description, facts, the README's body, then the settings", async () => {
		const page = await pageOf(examplePlugin({}, "plex"));

		const order = [
			"# Example",
			"Reads and writes plex playlists",
			"| version | 1.2.3 |",
			"What it is for.",
			"## Input",
			"## Settings",
		].map((text) => page.indexOf(text));
		expect(order).not.toContain(-1);
		expect(order).toEqual([...order].sort((a, b) => a - b));
	});

	test("keeps the README's body out of VitePress's templating, so `{{` shows as written", async () => {
		const page = await pageOf(examplePlugin({}, "plex"));

		const lines = page.split("\n");
		const [open, body, close] = [literal.open, "What it is for.", literal.close].map((line) =>
			lines.indexOf(line),
		);
		expect(open).toBeGreaterThan(-1);
		expect(body).toBeGreaterThan(open ?? -1);
		expect(close).toBeGreaterThan(lines.indexOf("## Connecting"));
		expect(close).toBeLessThan(lines.indexOf("## Settings"));
	});

	test("gives each component its label from the live-checks table", async () => {
		const facts = rowsOf(await pageOf(examplePlugin({}, "spotify")));

		expect(rowFor(facts, "input")?.[1]).toContain("experimental");
		expect(rowFor(facts, "output")?.[1]).toContain("experimental");

		const plex = rowsOf(await pageOf(examplePlugin({}, "plex")));
		expect(rowFor(plex, "input")?.[1]).toContain("live-checked");
		expect(rowFor(plex, "input")?.[1]).toContain("2026-12-01");
	});

	test("names the service, how it connects and its scopes where the plugin declares auth", async () => {
		const auth = defineAuth({
			service: "spotify",
			flow: "oauth2-pkce",
			scopes: ["playlist-read-private"],
		});

		const facts = rowsOf(await pageOf(examplePlugin({ auth })));

		expect(rowFor(facts, "service")?.[1]).toContain("spotify");
		expect(rowFor(facts, "scopes")?.[1]).toContain("`playlist-read-private`");
	});

	test("fails generate when the README is missing, naming the plugin", async () => {
		const generating = generate({
			repoRoot,
			pagesDir,
			registry: await registryOf(
				[examplePlugin(), examplePlugin({}, "plex"), examplePlugin({}, "spotify")],
				{ example: undefined },
			),
			liveChecks: liveChecksFixture,
		});

		await expect(generating).rejects.toThrow(/example: .*README\.md/);
	});
});

describe("the plugins index", () => {
	test("lists every plugin with its description and each component's label", async () => {
		await generate({
			repoRoot,
			pagesDir,
			registry: await registryOf([examplePlugin({}, "plex"), examplePlugin({}, "spotify")]),
			liveChecks: liveChecksFixture,
		});

		const index = await readFile(join(pagesDir, "plugins/index.md"), "utf8");
		for (const heading of ["## inputs", "## outputs"]) {
			const rows = rowsOf(sectionOf(index, heading));
			expect(rows.map((row) => row[0])).toEqual([
				"[Example](/plugins/plex)",
				"[Example](/plugins/spotify)",
			]);
			expect(rows[0]?.[1]).toBe("Reads and writes plex playlists");
		}
		expect(rowsOf(sectionOf(index, "## inputs"))[0]?.[2]).toContain("live-checked");
		expect(rowsOf(sectionOf(index, "## inputs"))[1]?.[2]).not.toContain("live-checked");
		expect(index).not.toContain("## modifiers");
		expect(index).toContain("{#labels}");
		expect(index).toContain("{#name-filter}");
	});

	test("groups the sidebar's entries by direction, a plugin in each group it belongs to", async () => {
		await generate({
			repoRoot,
			pagesDir,
			registry: await registryOf([examplePlugin({}, "plex"), examplePlugin({}, "spotify")]),
			liveChecks: liveChecksFixture,
		});

		const entries = [
			{ text: "Example", link: "/plugins/plex" },
			{ text: "Example", link: "/plugins/spotify" },
		];
		expect(pluginSidebar(join(pagesDir, "plugins"))).toEqual([
			{ text: "inputs", items: entries },
			{ text: "outputs", items: entries },
		]);
	});

	test("titles a page and its sidebar entry with the README's title as written", async () => {
		const title = "Rock {{n}} <Roll> *";
		const titled = readme.replace("# Example", `# ${title}`);
		await generate({
			repoRoot,
			pagesDir,
			registry: await registryOf([examplePlugin({}, "plex"), examplePlugin({}, "spotify")], {
				plex: titled,
			}),
			liveChecks: liveChecksFixture,
		});

		const page = await readFile(join(pagesDir, "plugins/plex.md"), "utf8");
		expect(page).not.toContain("{{");
		// VitePress renders a sidebar entry's text as HTML.
		const entry = pluginSidebar(join(pagesDir, "plugins"))[0]?.items[0]?.text ?? "";
		expect(entry).not.toMatch(/[<>\\]/);
		const shown = entry.replace(/&#(\d+);/g, (_, code: string) =>
			String.fromCharCode(Number(code)),
		);
		expect(shown).toBe(title);
	});
});

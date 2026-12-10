import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { Direction } from "./live-checks.ts";

/** Written by `generate` beside the pages: each plugin's directions, for the sidebar's groups. */
export const DIRECTIONS_FILE = "directions.json";

/** The sidebar's groups, in this order, each headed by its plural. */
export const directionGroups = [
	["input", "inputs"],
	["modifier", "modifiers"],
	["output", "outputs"],
] as const satisfies readonly (readonly [Direction, string])[];

/**
 * A page title, which `generate` escaped as Markdown, as the HTML VitePress puts in the sidebar:
 * the backslashes go, and the entities stay.
 */
const sidebarHtml = (title: string) => title.replace(/\\(.)/g, "$1");

export interface SidebarGroup {
	text: string;
	items: { text: string; link: string }[];
}

/**
 * The sidebar's plugin entries, read from the pages `generate` wrote, grouped into inputs,
 * modifiers and outputs in file-name order. A plugin with several directions is in each group.
 */
export function pluginSidebar(pluginsDir: string): SidebarGroup[] {
	const directions: Record<string, Direction[]> = JSON.parse(
		readFileSync(join(pluginsDir, DIRECTIONS_FILE), "utf8"),
	);
	const entries = readdirSync(pluginsDir)
		.filter((file) => file.endsWith(".md") && file !== "index.md")
		.sort()
		.map((file) => {
			const title = /^# (.+)$/m.exec(readFileSync(join(pluginsDir, file), "utf8"))?.[1];
			const name = basename(file, ".md");
			return {
				name,
				text: title === undefined ? name : sidebarHtml(title),
				link: `/plugins/${name}`,
			};
		});
	return directionGroups
		.map(([direction, heading]) => ({
			text: heading,
			items: entries
				.filter(({ name }) => directions[name]?.includes(direction))
				.map(({ text, link }) => ({ text, link })),
		}))
		.filter((group) => group.items.length > 0);
}

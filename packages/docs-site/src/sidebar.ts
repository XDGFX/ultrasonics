import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

/**
 * A page title, which `generate` escaped as Markdown, as the HTML VitePress puts in the sidebar:
 * the backslashes go, and the entities stay.
 */
const sidebarHtml = (title: string) => title.replace(/\\(.)/g, "$1");

/** The sidebar's plugin entries, read from the pages `generate` wrote, in file-name order. */
export function pluginSidebar(pluginsDir: string): { text: string; link: string }[] {
	return readdirSync(pluginsDir)
		.filter((file) => file.endsWith(".md") && file !== "index.md")
		.sort()
		.map((file) => {
			const title = /^# (.+)$/m.exec(readFileSync(join(pluginsDir, file), "utf8"))?.[1];
			const name = basename(file, ".md");
			return { text: title === undefined ? name : sidebarHtml(title), link: `/plugins/${name}` };
		});
}

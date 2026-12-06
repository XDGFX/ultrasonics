import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

/** The sidebar's plugin entries, read from the pages `generate` wrote, in file-name order. */
export function pluginSidebar(pluginsDir: string): { text: string; link: string }[] {
	return readdirSync(pluginsDir)
		.filter((file) => file.endsWith(".md") && file !== "index.md")
		.sort()
		.map((file) => {
			const title = /^# (.+)$/m.exec(readFileSync(join(pluginsDir, file), "utf8"))?.[1];
			const name = basename(file, ".md");
			return { text: title ?? name, link: `/plugins/${name}` };
		});
}

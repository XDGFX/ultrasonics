import type { LabelOf } from "./live-checks.ts";
import { directionOf, labelText, type PluginDoc } from "./plugin-page.ts";
import { inline } from "./settings-reference.ts";
import { directionGroups } from "./sidebar.ts";

const intro = `# plugins

A plugin is one piece of an applet: an input reads playlists or songs, a modifier changes them, and
an output writes them. Each plugin's page says what it reads or writes, how to connect it, its
limits and every setting, with the label the form shows. A plugin that does more than one of these,
such as reading and writing playlists, is listed under each.`;

// Each plugin's README links to these two anchors, so they don't change.
const explanations = `## live-checked and experimental {#labels}

Each input, modifier and output a plugin has carries one of two labels:

- **live-checked**: seen working against the real service, through the app, on the date given.
- **experimental**: built, and tested against recorded responses, but not yet seen working against
  the real service.

A plugin's input can be live-checked while its output is still experimental.

## the name filter {#name-filter}

A plugin that reads several playlists can pick them by name. Every such setting reads its patterns
the same way:

- Separate patterns with commas. Spaces around each pattern are ignored.
- A pattern matches a playlist's whole name, not part of it.
- \`*\` matches any run of characters, including none, and \`?\` matches exactly one.
- Case is ignored.
- Every other character matches itself. There is no way to match a literal \`*\`, \`?\` or comma.
- A playlist is picked when any one of the patterns matches it.

| patterns | picks | doesn't pick |
|---|---|---|
| \`Chill\` | \`chill\`, \`CHILL\` | \`Chill Vibes\` |
| \`chill*\` | \`Chill\`, \`Chill Vibes\` | \`Sunday Chill\` |
| \`*chill*\` | \`Sunday Chill\`, \`Chill Vibes\` | \`Workout\` |
| \`mix ?\` | \`Mix 1\`, \`mix A\` | \`Mix 10\` |
| \`Workout, Run*\` | \`Workout\`, \`Running\` | \`Workout 2\` |`;

/**
 * The plugins index: a table each for inputs, modifiers and outputs, listing every plugin with that
 * component and its label, then what the labels mean. A plugin with several components is in each.
 */
export function pluginsIndex(docs: PluginDoc[], labelOf: LabelOf): string {
	const sorted = docs.toSorted((a, b) => a.plugin.name.localeCompare(b.plugin.name));
	const tables = directionGroups.flatMap(([direction, heading]) => {
		const rows = sorted
			.filter(({ plugin }) => plugin.components.some((c) => directionOf[c] === direction))
			.map(
				({ plugin, title }) =>
					`| [${inline(title)}](/plugins/${plugin.name}) | ${inline(plugin.description)} | ${labelText(labelOf(plugin.name, direction))} |`,
			);
		if (rows.length === 0) return [];
		return [
			[`## ${heading}`, "", "| plugin | what it does | label |", "|---|---|---|", ...rows].join(
				"\n",
			),
		];
	});
	return [intro, ...tables, explanations].join("\n\n").concat("\n");
}

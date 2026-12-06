import type { LabelOf } from "./live-checks.ts";
import { directionOf, labelText, type PluginDoc } from "./plugin-page.ts";
import { inline } from "./settings-reference.ts";

const intro = `# plugins

A plugin is one piece of an applet: an input reads playlists or songs, a modifier changes them, and
an output writes them. Each plugin's page says what it reads or writes, how to connect it, its
limits and every setting, with the label the form shows.`;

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

/** The plugins index: every plugin, its components and their labels, and what the labels mean. */
export function pluginsIndex(docs: PluginDoc[], labelOf: LabelOf): string {
	const rows = docs.map(({ plugin, title }) => {
		const components = plugin.components
			.map((component) => {
				const direction = directionOf[component];
				return `${direction}: ${labelText(labelOf(plugin.name, direction))}`;
			})
			.join("<br>");
		return `| [${inline(title)}](/plugins/${plugin.name}) | ${inline(plugin.description)} | ${components} |`;
	});
	return [
		intro,
		["| plugin | what it does | components |", "|---|---|---|", ...rows].join("\n"),
		explanations,
	]
		.join("\n\n")
		.concat("\n");
}

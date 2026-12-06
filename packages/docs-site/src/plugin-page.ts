import { Component, type Flow, type JSONSchema, type Plugin } from "@ultrasonics/plugin-sdk";
import type { Direction, Label, LabelOf } from "./live-checks.ts";
import { inline, isEmptySchema, noSettings, schemaReference } from "./settings-reference.ts";

/** A plugin as its page is built: loaded, its README split, its schemas through `toFormSchema`. */
export interface PluginDoc {
	plugin: Plugin;
	title: string;
	body: string;
	/** Form JSON Schema for each component's instance settings, its persistent settings and fields. */
	forms: {
		instance: Partial<Record<Component, JSONSchema>>;
		persistent?: JSONSchema;
		auth?: JSONSchema;
	};
}

export const directionOf = {
	inputs: "input",
	modifiers: "modifier",
	outputs: "output",
} as const satisfies Record<Component, Direction>;

/** Where the index explains the two labels; every label links there. */
export const labelsLink = "/plugins/#labels";

export function labelText(label: Label): string {
	if (label.kind === "experimental") return `[experimental](${labelsLink})`;
	return `[live-checked](${labelsLink})${label.date ? ` on ${label.date}` : ""}`;
}

const flowText = {
	"oauth2-pkce": "signing in to the service in your browser (OAuth 2.0 with PKCE)",
	oauth2: "signing in to the service in your browser (OAuth 2.0)",
	token: "details you enter in its connect wizard",
	none: "nothing to enter",
} as const satisfies Record<Flow, string>;

function factsTable(doc: PluginDoc, labelOf: LabelOf): string {
	const { plugin } = doc;
	const rows: [string, string][] = [
		["version", plugin.version],
		["mode", plugin.mode.join(", ")],
		...plugin.components.map((component): [string, string] => [
			directionOf[component],
			labelText(labelOf(plugin.name, directionOf[component])),
		]),
	];
	if (plugin.auth) {
		rows.push(["service", `\`${plugin.auth.service}\``]);
		rows.push(["connects by", flowText[plugin.auth.flow]]);
		if ("scopes" in plugin.auth && plugin.auth.scopes.length > 0) {
			rows.push(["scopes", plugin.auth.scopes.map((scope) => `\`${scope}\``).join(", ")]);
		}
	}
	return [
		`| plugin | \`${plugin.name}\` |`,
		"|---|---|",
		...rows.map(([fact, value]) => `| ${fact} | ${value} |`),
	].join("\n");
}

/**
 * Fences a README's body and the settings so VitePress shows them as written: it compiles each page
 * as a Vue template, where a `{{` even in inline code is an expression. Six colons, so a container
 * opened inside still nests.
 */
export const literal = { open: ":::::: v-pre", close: "::::::" } as const;

const fenced = (markdown: string) => `${literal.open}\n\n${markdown}\n\n${literal.close}`;

function settingsSection(doc: PluginDoc): string {
	const { plugin, forms } = doc;
	const blocks: string[] = [];
	for (const component of Component.options) {
		const schema = forms.instance[component];
		if (!schema || isEmptySchema(schema)) continue;
		blocks.push(
			schemaReference(
				schema,
				directionOf[component],
				`Set on each ${directionOf[component]} that uses this plugin in an applet.`,
			),
		);
	}
	if (forms.persistent && !isEmptySchema(forms.persistent)) {
		blocks.push(
			schemaReference(
				forms.persistent,
				"plugin",
				`Set once for every applet, on the settings screen under **plugins:**, then \`${plugin.name}\`.`,
			),
		);
	}
	if (forms.auth && plugin.auth?.flow === "token" && !isEmptySchema(forms.auth)) {
		blocks.push(
			schemaReference(
				forms.auth,
				"connection",
				`Entered when you connect \`${plugin.auth.service}\` on the settings screen, under **services:**.`,
			),
		);
	}
	return ["## Settings", blocks.length > 0 ? fenced(blocks.join("\n\n")) : noSettings].join("\n\n");
}

/** A description as the UI shows it, ended as a sentence. */
const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

/** A plugin's page: its title, description and facts, its README's body, then its settings. */
export function pluginPage(doc: PluginDoc, labelOf: LabelOf): string {
	return [
		`# ${inline(doc.title)}`,
		inline(sentence(doc.plugin.description)),
		factsTable(doc, labelOf),
		fenced(doc.body),
		settingsSection(doc),
	]
		.filter((part) => part !== "")
		.join("\n\n")
		.concat("\n");
}

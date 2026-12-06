import type { Component, Plugin } from "@ultrasonics/plugin-sdk";

/** What the README rules read of a plugin. */
export type ReadmeSubject = Pick<Plugin, "name" | "components"> & {
	auth?: Pick<NonNullable<Plugin["auth"]>, "service" | "flow"> | undefined;
};

/** The section a README must have for each component the plugin has. */
export const componentSection = {
	inputs: "Input",
	modifiers: "Modifier",
	outputs: "Output",
} as const satisfies Record<Component, string>;

/** Each line, with `inFence` set for a line inside a fenced code block, fences included. */
function linesOf(readme: string): { text: string; inFence: boolean }[] {
	let fence: string | undefined;
	return readme.split("\n").map((text) => {
		const marker = /^\s*(`{3,}|~{3,})/.exec(text)?.[1];
		if (fence === undefined && marker) {
			fence = marker;
			return { text, inFence: true };
		}
		if (fence !== undefined) {
			// A closing fence carries no info string, so "```ts" inside a block is content.
			const closing = /^\s*(`{3,}|~{3,})\s*$/.exec(text)?.[1];
			if (closing?.startsWith(fence)) fence = undefined;
			return { text, inFence: true };
		}
		return { text, inFence: false };
	});
}

const headingsOf = (readme: string, level: number) => {
	const prefix = `${"#".repeat(level)} `;
	return linesOf(readme)
		.filter(({ text, inFence }) => !inFence && text.startsWith(prefix))
		.map(({ text }) => text.slice(prefix.length).trim());
};

/** The README's `#` title and everything after its title line. */
export function splitReadme(readme: string): { title: string; body: string } {
	const lines = readme.split("\n");
	const at = lines.findIndex((line) => line.trim() !== "");
	return {
		title: (lines[at] ?? "").replace(/^# /, "").trim(),
		body: lines
			.slice(at + 1)
			.join("\n")
			.trim(),
	};
}

/**
 * What a plugin's README lacks, each naming the plugin and what to add. A README opens with one `#`
 * title, has a section per component, and says how to connect a service the user must connect.
 */
export function readmeProblems(plugin: ReadmeSubject, readme: string | undefined): string[] {
	const problem = (text: string) => `${plugin.name}: ${text}`;
	if (readme === undefined) {
		return [problem("add a README.md beside its package.json, written for the plugin's page")];
	}

	const problems: string[] = [];
	const firstLine = readme.split("\n").find((line) => line.trim() !== "") ?? "";
	if (!firstLine.startsWith("# ") || headingsOf(readme, 1).length !== 1) {
		problems.push(problem(`open the README with one "# " title, the plugin's name`));
	}

	const sections = new Set(headingsOf(readme, 2));
	for (const component of plugin.components) {
		const section = componentSection[component];
		if (!sections.has(section)) {
			problems.push(problem(`add a "## ${section}" section, since it has that component`));
		}
	}
	if (plugin.auth && plugin.auth.flow !== "none" && !sections.has("Connecting")) {
		problems.push(
			problem(`add a "## Connecting" section saying how to connect ${plugin.auth.service}`),
		);
	}
	return problems;
}

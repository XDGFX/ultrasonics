import { readFile } from "node:fs/promises";

/** A component as the live-checks table and the plugin pages name it. */
export type Direction = "input" | "modifier" | "output";

/** Whether a component has been seen working against the real service. */
export type Label = { kind: "live-checked"; date?: string } | { kind: "experimental" };

export type LabelOf = (plugin: string, direction: Direction) => Label;

const required = ["plugin", "direction", "outcome"] as const;
const outcomes = new Set(["live-checked", "not yet", "failed"]);

/** A table row's cells, trimmed and without the backticks the file writes names in. */
const cellsOf = (line: string) =>
	line
		.trim()
		.replace(/^\||\|$/g, "")
		.split("|")
		.map((cell) => cell.trim().replace(/^`(.*)`$/, "$1"));

const isTableLine = (line: string) => line.trim().startsWith("|");
const isDelimiter = (line: string) => /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/.test(line.trim());

/** Each table in the file: its header cells, lower-cased, and its body rows. */
function tablesOf(text: string): { header: string[]; rows: string[][] }[] {
	const lines = text.split("\n");
	const tables: { header: string[]; rows: string[][] }[] = [];
	for (let index = 0; index < lines.length; index++) {
		const line = lines[index] ?? "";
		const next = lines[index + 1] ?? "";
		if (!isTableLine(line) || !isDelimiter(next)) continue;
		const header = cellsOf(line).map((cell) => cell.toLowerCase());
		const rows: string[][] = [];
		index += 2;
		while (index < lines.length && isTableLine(lines[index] ?? "")) {
			rows.push(cellsOf(lines[index] ?? ""));
			index++;
		}
		tables.push({ header, rows });
	}
	return tables;
}

/**
 * Reads each component's label from `docs/reference/live-checks.md`: the first table with plugin,
 * direction and outcome columns. A component with no row is experimental, and a later row for the
 * same component overrides an earlier one. A missing file makes everything experimental, with a
 * warning; a file whose table can't be read, or names what doesn't exist, throws.
 */
export async function readLiveChecks(
	file: string,
	plugins: ReadonlyMap<string, readonly Direction[]>,
	warn: (message: string) => void,
): Promise<LabelOf> {
	let text: string;
	try {
		text = await readFile(file, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		warn(`${file} doesn't exist, so every plugin is labelled experimental.`);
		return () => ({ kind: "experimental" });
	}

	const table = tablesOf(text).find(({ header }) =>
		required.every((column) => header.includes(column)),
	);
	if (!table) {
		throw new Error(`${file} has no table with plugin, direction and outcome columns.`);
	}
	const [plugin, direction, outcome] = required.map((column) => table.header.indexOf(column));
	const date = table.header.indexOf("date");

	const labels = new Map<string, Label>();
	for (const row of table.rows) {
		const name = row[plugin ?? -1] ?? "";
		const component = row[direction ?? -1] ?? "";
		const result = row[outcome ?? -1] ?? "";
		const components = plugins.get(name);
		if (!components) throw new Error(`${file} names a plugin "${name}" that isn't registered.`);
		if (!components.includes(component as Direction)) {
			throw new Error(`${file}: "${name}" has no ${component}.`);
		}
		if (!outcomes.has(result)) {
			throw new Error(
				`${file}: "${name}" ${component} has the outcome "${result}", not one of ${[...outcomes].join(", ")}.`,
			);
		}
		const day = row[date] ?? "";
		labels.set(
			`${name} ${component}`,
			result !== "live-checked"
				? { kind: "experimental" }
				: /^\d{4}-\d{2}-\d{2}$/.test(day)
					? { kind: "live-checked", date: day }
					: { kind: "live-checked" },
		);
	}
	return (name, component) => labels.get(`${name} ${component}`) ?? { kind: "experimental" };
}

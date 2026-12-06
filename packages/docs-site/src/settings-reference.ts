import type { JSONSchema } from "@ultrasonics/plugin-sdk";

/** What a field's kind column says, by the form's own kinds. */
export const kindName = {
	text: "text",
	number: "number",
	integer: "whole number",
	boolean: "on or off",
	enum: "one of",
} as const;

/** What a field's third column says: whether the form needs it, or what it starts as. */
export const presenceName = {
	required: "required",
	optional: "optional",
	defaulted: (value: string) => `default ${value}`,
} as const;

/** Added to a secret field's description. */
export const secretNote = "Secret: once saved, it is never shown again.";

/** The whole settings section of a plugin with nothing to set. */
export const noSettings = "This plugin has no settings.";

const isSchema = (value: unknown): value is JSONSchema =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Text as inline Markdown that VitePress renders literally: Markdown's own characters escaped, and
 * `{` and `<` as entities, since VitePress compiles each page as a Vue template.
 */
export function inline(text: string): string {
	return text
		.replace(/\s*\n\s*/g, " ")
		.replace(/[\\`*_[\]|#]/g, (character) => `\\${character}`)
		.replace(/[{}<>]/g, (character) => `&#${character.charCodeAt(0)};`);
}

const code = (value: unknown) => `\`${String(value).replace(/`/g, "'")}\``;

/** A field's value as the form shows it. */
const shown = (value: unknown) =>
	typeof value === "boolean" ? (value ? "on" : "off") : code(value);

const isWide = (bound: unknown): boolean =>
	typeof bound !== "number" || Math.abs(bound) >= Number.MAX_SAFE_INTEGER;

/** A number's bounds, leaving out the safe-integer range Zod gives every whole number. */
function rangeOf(schema: JSONSchema): string {
	const low = isWide(schema.minimum) ? undefined : schema.minimum;
	const high = isWide(schema.maximum) ? undefined : schema.maximum;
	if (low !== undefined && high !== undefined) return `, ${low} to ${high}`;
	if (low !== undefined) return `, at least ${low}`;
	if (high !== undefined) return `, at most ${high}`;
	return "";
}

function kindOf(schema: JSONSchema): string {
	if (schema.enum) return `${kindName.enum} ${schema.enum.map(code).join(", ")}`;
	switch (schema.type) {
		case "boolean":
			return kindName.boolean;
		case "integer":
			return `${kindName.integer}${rangeOf(schema)}`;
		case "number":
			return `${kindName.number}${rangeOf(schema)}`;
		default:
			return kindName.text;
	}
}

const titleOf = (schema: JSONSchema, key: string) =>
	typeof schema.title === "string" ? schema.title : key;

const textOf = (value: unknown) => (typeof value === "string" ? value : undefined);

const warningBlock = (warning: string, title?: string) =>
	`::: warning${title ? ` ${inline(title)}` : ""}\n${inline(warning)}\n:::`;

/** An object's fields as a table, then a warning block for each field that carries one. */
function fieldsTable(object: JSONSchema, skip?: string): string[] {
	const required = new Set(object.required ?? []);
	const fields = Object.entries(object.properties ?? {}).filter(
		(entry): entry is [string, JSONSchema] => entry[0] !== skip && isSchema(entry[1]),
	);
	if (fields.length === 0) return [];

	const rows = fields.map(([key, field]) => {
		const presence =
			field.default !== undefined
				? presenceName.defaulted(shown(field.default))
				: required.has(key)
					? presenceName.required
					: presenceName.optional;
		const description = [textOf(field.description), field.secret === true ? secretNote : undefined]
			.filter((part) => part !== undefined)
			.join(" ");
		return `| ${inline(titleOf(field, key))} | ${kindOf(field)} | ${presence} | ${inline(description)} |`;
	});
	const warnings = fields.flatMap(([key, field]) => {
		const warning = textOf(field.warning);
		return warning ? [warningBlock(warning, titleOf(field, key))] : [];
	});
	return [
		"| setting | kind | needed | what it does |",
		"|---|---|---|---|",
		...rows,
		...warnings.map((block) => `\n${block}`),
	];
}

/** The key whose value is a constant in every variant: how the form tells variants apart. */
function discriminatorOf(variants: JSONSchema[]): string | undefined {
	return Object.keys(variants[0]?.properties ?? {}).find((key) =>
		variants.every((variant) => {
			const property = variant.properties?.[key];
			return isSchema(property) && property.const !== undefined;
		}),
	);
}

/** Whether a form for this schema would ask anything at all. */
export function isEmptySchema(schema: JSONSchema): boolean {
	return !schema.oneOf && Object.keys(schema.properties ?? {}).length === 0;
}

/** One block of the settings reference: a `###` heading, its intro, then the schema's fields. */
export function schemaReference(schema: JSONSchema, heading: string, intro: string): string {
	const lines = [`### ${heading}`, "", intro, ""];
	const description = textOf(schema.description);
	if (description) lines.push(inline(description), "");
	const warning = textOf(schema.warning);
	if (warning) lines.push(warningBlock(warning), "");

	const variants = (schema.oneOf ?? []).filter(isSchema);
	if (variants.length === 0) return [...lines, ...fieldsTable(schema)].join("\n");

	const discriminator = discriminatorOf(variants);
	const legend = variants
		.map((variant) => variant.properties?.[discriminator ?? ""])
		.find((property) => isSchema(property) && typeof property.title === "string");
	lines.push(
		`Choose one under ${isSchema(legend) ? inline(titleOf(legend, "")) : inline(discriminator ?? "")}:`,
	);
	for (const variant of variants) {
		const value = variant.properties?.[discriminator ?? ""];
		const constant = isSchema(value) ? String(value.const) : "";
		lines.push(
			"",
			`#### ${inline(typeof variant.title === "string" ? variant.title : constant)}`,
			"",
		);
		const variantDescription = textOf(variant.description);
		if (variantDescription) lines.push(inline(variantDescription), "");
		const variantWarning = textOf(variant.warning);
		if (variantWarning) lines.push(warningBlock(variantWarning), "");
		const table = fieldsTable(variant, discriminator);
		lines.push(...(table.length > 0 ? table : ["Nothing more to set."]));
	}
	return lines.join("\n");
}

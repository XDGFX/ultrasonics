/** Decimal units, as a stick's capacity is sold. */
const units: [string, number][] = [
	["KB", 1e3],
	["MB", 1e6],
	["GB", 1e9],
];

const shown = (bytes: number, scale: number) => (bytes / scale).toFixed(1);

/** `bytes` to one decimal place in KB, MB or GB (spec #344, "Checking the space first"). */
export function byteSize(bytes: number): string {
	// The smallest unit whose rounded figure stays under 1000, so never "1000.0 KB".
	const [unit, scale] = units.find(([, scale]) => Number(shown(bytes, scale)) < 1000) ?? [
		"GB",
		1e9,
	];
	return `${shown(bytes, scale)} ${unit}`;
}

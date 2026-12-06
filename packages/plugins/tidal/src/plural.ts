/** `1 song`, `2 songs`: a count with its noun, for log lines. */
export const plural = (count: number, one: string, many: string) =>
	`${count} ${count === 1 ? one : many}`;

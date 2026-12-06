/** `count` and the noun for it, as a log line says it. */
export const plural = (count: number, one: string, many: string) =>
	`${count} ${count === 1 ? one : many}`;

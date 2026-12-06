/** Where the server writes its operator-facing log. */
export interface Logger {
	/** For what an operator need not see, such as a daily check that learnt nothing. */
	debug(message: string): void;
	info(message: string): void;
	warn(message: string): void;
	/** `error` carries the stack; it is logged, never returned to a client. */
	error(message: string, error?: unknown): void;
}

/**
 * Logs to the console. Debug lines are printed only with `LOG_LEVEL=debug`; any other value is as
 * unset, because a mistyped log level is harmless.
 */
export function consoleLogger(
	env: Record<string, string | undefined>,
	out: Pick<Console, "debug" | "info" | "warn" | "error"> = console,
): Logger {
	const debugging = env.LOG_LEVEL?.trim() === "debug";
	return {
		debug: (message) => {
			if (debugging) out.debug(message);
		},
		info: (message) => out.info(message),
		warn: (message) => out.warn(message),
		error: (message, error) =>
			error === undefined ? out.error(message) : out.error(message, error),
	};
}

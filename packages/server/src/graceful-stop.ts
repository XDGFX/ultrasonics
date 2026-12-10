import type { BootResult } from "./boot.ts";
import type { Logger } from "./logger.ts";

export interface GracefulStopOptions {
	/** The boot in progress or done; a stop before it settles waits for it. */
	booting: Promise<BootResult>;
	logger: Logger;
	/** Ends the process; `process.exit` when absent. */
	exit?: (code: number) => void;
}

/**
 * The one stop every stop path calls, such as a signal or the desktop's Exit: the first call drains
 * the server and exits 0, or 1 if stopping throws, and any later call does nothing.
 */
export function gracefulStop({
	booting,
	logger,
	exit = (code) => process.exit(code),
}: GracefulStopOptions): (reason: string) => Promise<void> {
	let stopping = false;
	return async (reason) => {
		if (stopping) return;
		stopping = true;
		logger.info(`Received ${reason}; stopping`);
		try {
			const result = await booting;
			if (result.ok) await result.stop();
		} catch (error) {
			logger.error("ultrasonics failed to stop cleanly:", error);
			exit(1);
			return;
		}
		exit(0);
	};
}

// The process entry: boots the server, or explains every setting it refused and exits non-zero.
import { officialPlugins } from "@ultrasonics/registry";
import { boot } from "./boot.ts";
import { refusalMessage } from "./boot-refusal.ts";
import { gracefulStop } from "./graceful-stop.ts";
import { consoleLogger } from "./logger.ts";

const logger = consoleLogger(process.env);
const booting = boot({ env: process.env, registry: officialPlugins, logger });

// Handled before boot settles, because as PID 1 in a container an unhandled signal is ignored and
// Docker kills the process.
const stop = gracefulStop({ booting, logger });
process.on("SIGTERM", stop);
process.on("SIGINT", stop);

try {
	const result = await booting;
	if (!result.ok) {
		console.error(refusalMessage(result.problems));
		process.exit(1);
	}
} catch (error) {
	console.error("ultrasonics failed to start:", error);
	process.exit(1);
}

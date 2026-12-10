import { resolve } from "node:path";
import { WORKER_CAP, WorkerExecutor } from "@ultrasonics/core";
import type { PluginRegistry } from "@ultrasonics/plugin-sdk";
import { boot, consoleLogger, gracefulStop, refusalMessage } from "@ultrasonics/server";
import { type AppFiles, unpackAppFiles } from "./app-files.ts";

/** What the generated entry point knows at build time (ADR-0044). */
export interface DesktopBuild {
	/** The registry's compiled form, naming each plugin's bundled entry point. */
	registry: PluginRegistry;
	/** The module URL of the bundled plugin worker. */
	workerEntry: string;
	app: AppFiles;
	/** The release this build was stamped with; an unstamped build reports the dev version. */
	version: string | undefined;
}

/**
 * Runs the single-file build: unpacks the UI and migrations into the data folder, boots with them,
 * and stops on `SIGINT` and `SIGTERM` as `main.ts` does.
 */
export async function startDesktop(build: DesktopBuild): Promise<void> {
	const { DATA_DIR, ...env } = process.env;
	// Resolved once and passed to boot as its default, so the unpack and boot name one folder.
	const dataFolder = resolve(DATA_DIR?.trim() || "data");
	const logger = consoleLogger(env);
	const { web, migrations } = await unpackAppFiles(dataFolder, build.app);
	const booting = boot({
		env: { ...env, ULTRASONICS_VERSION: build.version },
		registry: build.registry,
		logger,
		defaultDataDir: dataFolder,
		// This computer only until the user opens it to the network (ADR-0045 §6).
		offersNetworkAccess: true,
		webRoot: web,
		migrationsFolder: migrations,
		executor: new WorkerExecutor({ cap: WORKER_CAP, workerEntry: build.workerEntry }),
	});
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
}

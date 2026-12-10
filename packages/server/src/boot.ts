import { getConnInfo } from "@hono/bun";
import { createRunQueue, type PluginExecutor, WORKER_CAP, WorkerExecutor } from "@ultrasonics/core";
import { type OpenDatabase, openDatabase, V1DatabaseError } from "@ultrasonics/db";
import { systemModule } from "@ultrasonics/db/system";
import type { PluginRegistry } from "@ultrasonics/plugin-sdk";
import { importV1 } from "@ultrasonics/v1-import";
import { createApp } from "./app.ts";
import { PkceFlow, type PkceFlowOptions } from "./auth/pkce-flow.ts";
import { openAuthSourceSetting } from "./auth-source-setting.ts";
import { loadCatalogue } from "./catalogue.ts";
import {
	type ConfigurationProblem,
	DATABASE_FILE,
	parseConfiguration,
	V1_DATABASE_FILE,
} from "./configuration.ts";
import type { Logger } from "./logger.ts";
import { resolveListenAddress } from "./network-access.ts";
import { operatorSettings } from "./operator-settings.ts";
import { IDLE_TIMEOUT_SECONDS } from "./run-routes.ts";
import type { SelfUpdater } from "./self-updater.ts";
import { UPDATE_CHECK_LINES, type UpdateCheckOptions, updateCheckState } from "./update-check.ts";
import { runningVersion } from "./version.ts";

export interface BootOptions {
	env: Record<string, string | undefined>;
	registry: PluginRegistry;
	logger: Logger;
	/** Where data lives when `DATA_DIR` is unset: `/config` in the image, `./data` outside it. */
	defaultDataDir?: string;
	webRoot?: string;
	/** The database's migrations: `@ultrasonics/db`'s own when absent (ADR-0044). */
	migrationsFolder?: string;
	/** Where `oauth2-pkce` services authorise; the real services' when absent. */
	oauth?: PkceFlowOptions;
	/**
	 * Where plugin handlers run. A `WorkerExecutor` capped at `WORKER_CAP` when absent (ADR-0031);
	 * tests whose fixture plugins have no real path pass the in-process one.
	 */
	executor?: PluginExecutor;
	/** Where and when the update check asks; GitHub's release list, daily, when absent. */
	updateCheck?: UpdateCheckOptions;
	/** How the build replaces itself with a newer release; only the desktop app has one (ADR-0047). */
	selfUpdater?: SelfUpdater;
	/** How long `stop` waits for running runs; {@link SHUTDOWN_GRACE_MS} when absent. */
	shutdownGraceMs?: number;
	/**
	 * The build offers the network access setting, so it listens on `127.0.0.1` until that is open
	 * (ADR-0045 §6). Only the desktop app sets it; without it, boot listens on every interface.
	 */
	offersNetworkAccess?: boolean;
}

/**
 * How long a stop waits for running runs to end, leaving Docker's 10 s room for the interrupted
 * runs' writes on a slow disk before it kills the process.
 */
export const SHUTDOWN_GRACE_MS = 7_000;

/** How the log line that boot is serving begins, which tests wait on. */
export const LISTENING = "ultrasonics is listening on";

function v1DatabaseRefusal(path: string): string {
	return `${path} is a v1 ultrasonics database, so v2 will not migrate it. v2 keeps its own database in ${DATABASE_FILE} and imports v1's from ${V1_DATABASE_FILE} in the same directory, reading it without modifying it. Keep v1's database as ${V1_DATABASE_FILE}; v2 creates its own beside it.`;
}

/** What refused boot: a setting, or `plugins` for a build bug in the catalogue. */
export type BootResult =
	| { ok: true; server: Bun.Server<undefined>; stop(): Promise<void> }
	| { ok: false; problems: ConfigurationProblem[] };

/**
 * Boots in ADR-0015 §3's order: configuration, the database (backup, migrate, the account), the
 * auth source in effect (ADR-0043 §2), interrupt leftover runs, the plugin catalogue, the v1
 * import, the scheduler, then listen. A database failure throws, for the caller to exit loudly.
 */
export async function boot(options: BootOptions): Promise<BootResult> {
	const { logger } = options;
	const version = runningVersion(options.env);
	logger.info(`ultrasonics ${version}`);
	const parsed = await parseConfiguration(options.env, {
		dataDir: options.defaultDataDir ?? "./data",
	});
	if (!parsed.ok) return { ok: false, problems: parsed.problems };
	const { configuration } = parsed;

	let db: OpenDatabase;
	try {
		db = await openDatabase({
			path: configuration.databasePath,
			encryptionKey: configuration.encryptionKey,
			migrationsFolder: options.migrationsFolder,
		});
	} catch (error) {
		if (!(error instanceof V1DatabaseError)) throw error;
		return {
			ok: false,
			problems: [{ setting: "DATA_DIR", message: v1DatabaseRefusal(error.path) }],
		};
	}
	try {
		const opened = await openAuthSourceSetting(db, configuration.authSource);
		if (!opened.ok) {
			db.close();
			return { ok: false, problems: [opened.problem] };
		}
		const authSource = opened.setting;
		const { source, fixed } = authSource.current();

		const interrupted = await systemModule(db).interruptRunning(Date.now());
		logger.info(
			`Marked ${interrupted} run${interrupted === 1 ? "" : "s"} left running by the last process as interrupted`,
		);

		const catalogue = await loadCatalogue(options.registry);
		if (!catalogue.ok) {
			db.close();
			return {
				ok: false,
				problems: catalogue.problems.map((message) => ({ setting: "plugins", message })),
			};
		}

		await importV1({
			db,
			plugins: catalogue.catalogue.plugins,
			dataDir: configuration.dataDir,
			env: options.env,
			authSource: source,
			logger,
		});

		const listen = await resolveListenAddress(db, {
			offersNetworkAccess: options.offersNetworkAccess ?? false,
			host: configuration.host,
		});

		const { app, scheduler, runs, updateChecker } = await createApp({
			configuration,
			authSource,
			networkAccess: listen.networkAccess,
			loopbackOnly: listen.loopbackOnly,
			db,
			registry: options.registry,
			catalogue: catalogue.catalogue,
			version,
			queue: createRunQueue(),
			// One for the whole server, so the cap holds across runs and accounts.
			executor: options.executor ?? new WorkerExecutor({ cap: WORKER_CAP }),
			clientAddress: (c) => getConnInfo(c).remote.address,
			logger,
			...(options.webRoot ? { webRoot: options.webRoot } : {}),
			...(options.oauth ? { pkce: new PkceFlow(options.oauth) } : {}),
			...(options.updateCheck ? { updateCheck: options.updateCheck } : {}),
			...(options.selfUpdater ? { selfUpdater: options.selfUpdater } : {}),
		});
		// The first tick is now, which is how a slot missed while the server was down runs once.
		scheduler.start();
		let server: Bun.Server<undefined>;
		try {
			server = Bun.serve({
				port: configuration.port,
				...(listen.hostname === undefined ? {} : { hostname: listen.hostname }),
				fetch: app.fetch,
				idleTimeout: IDLE_TIMEOUT_SECONDS,
			});
		} catch (error) {
			// A port in use: stop what has started, before the database closes under it.
			await scheduler.stop();
			await runs.drain(0);
			throw error;
		}
		logger.info(
			`${LISTENING} ${server.url} (auth source ${source}${fixed.source ? ", set by AUTH_SOURCE" : ""})`,
		);
		const checking = updateCheckState({
			configured: configuration.updateCheck,
			stored: await operatorSettings(db).dailyUpdateCheck(),
			authSource: source,
			version,
		});
		if (checking !== "hosted") logger.info(UPDATE_CHECK_LINES[checking]);
		// Never awaited: its first request is minutes away, and no answer is worth holding boot for.
		updateChecker?.start();
		return {
			ok: true,
			server,
			stop: async () => {
				await updateChecker?.stop();
				await server.stop(true);
				await scheduler.stop();
				await runs.drain(options.shutdownGraceMs ?? SHUTDOWN_GRACE_MS);
				db.close();
			},
		};
	} catch (error) {
		db.close();
		throw error;
	}
}

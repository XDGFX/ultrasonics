import { homedir } from "node:os";
import { join } from "node:path";
import { WORKER_CAP, WorkerExecutor } from "@ultrasonics/core";
import type { PluginRegistry } from "@ultrasonics/plugin-sdk";
import {
	type BootOptions,
	type BootResult,
	boot,
	consoleLogger,
	DEFAULT_PORT,
	gracefulStop,
	type Logger,
	refusalMessage,
} from "@ultrasonics/server";
import { type AppFiles, unpackAppFiles } from "./app-files.ts";
import { dataFolder } from "./data-folder.ts";
import { FATAL_TITLE, fatalMessage, printFatal, type ShowFatal } from "./fatal-message.ts";
import { logFile } from "./log-file.ts";
import { macMenuBar, showMacAlert } from "./mac-menu-bar.ts";
import { openBrowser, type Spawn } from "./open-browser.ts";
import { desktopSelfUpdater, removeSetAside } from "./self-update.ts";
import { type InstanceCheck, removeLock, runningInstance, writeLock } from "./single-instance.ts";
import { originalPath } from "./translocation.ts";
import type { Tray } from "./tray.ts";
import { windowsMessageBox } from "./windows-message-box.ts";
import { windowsTray } from "./windows-tray.ts";

/** What the generated entry point knows at build time (ADR-0044). */
export interface DesktopBuild {
	/** The registry's compiled form, naming each plugin's bundled entry point. */
	registry: PluginRegistry;
	/** The module URL of the bundled plugin worker. */
	workerEntry: string;
	/** The module URL of the bundled Windows notification-area icon worker. */
	trayWorkerEntry: string;
	app: AppFiles;
	/** The release this build was stamped with; an unstamped build reports the dev version. */
	version: string | undefined;
}

/** Every OS call the app makes, so each path can be tested on any OS. */
export interface DesktopSystem extends InstanceCheck {
	platform: NodeJS.Platform;
	env: Record<string, string | undefined>;
	home: string;
	pid: number;
	spawn: Spawn;
	sleep(ms: number): Promise<void>;
	now(): Date;
	/** Where Linux echoes the log. */
	terminal: Pick<Console, "debug" | "info" | "warn" | "error">;
	showFatal: ShowFatal;
	/** The OS's icon for the running app, or none (Linux). */
	tray(options: { trayWorkerEntry: string; logger: Logger }): Tray | undefined;
	/** Calls `stop` with the signal's name on `SIGINT` and `SIGTERM`. */
	onStopSignal(stop: (reason: string) => Promise<void>): void;
	/** Calls `crash` with any uncaught error or unhandled rejection. */
	onCrash(crash: (error: unknown) => void): void;
	exit(code: number): void;
	boot(options: BootOptions): Promise<BootResult>;
	arch: string;
	/** The running executable's path, which an update replaces. */
	execPath: string;
	/** Unpacks a `.zip` into a folder (macOS updates). */
	unzip(zip: string, into: string): Promise<void>;
	/** Starts `executable` on its own, to outlive this process, with `env` added to this one's. */
	relaunch(executable: string, env: Record<string, string>): void;
}

/** Set on an app an update started: the pid it waits for before starting, and opens no browser. */
export const RESTARTED_FROM = "ULTRASONICS_RESTARTED_FROM";
/** How long a restarted app waits for the one it replaced to exit. */
export const RESTART_WAIT_MS = 60_000;
const RESTART_POLL_MS = 200;
/** Lets the install's answer reach the browser before the stop closes the server. */
const RESTART_DELAY_MS = 500;

export const LOG_FILE = join("logs", "ultrasonics.log");
export const LOCK_FILE = "ultrasonics.lock";

/** How long a start that found its port taken waits before asking the lock file again. */
export const PORT_RECHECK_MS = 2_000;

export function alreadyRunningLine(url: string): string {
	return `ultrasonics is already running at ${url}; opened it`;
}

export function portInUseMessage(port: number): string {
	return `Port ${port} is in use by another program, so ultrasonics can't start. Close that program, or set PORT to a free port.`;
}

function isPortInUse(error: unknown): boolean {
	return (
		typeof error === "object" && error !== null && "code" in error && error.code === "EADDRINUSE"
	);
}

/** Writes each line to both loggers. */
function both(first: Logger, second: Logger): Logger {
	return {
		debug: (message) => {
			first.debug(message);
			second.debug(message);
		},
		info: (message) => {
			first.info(message);
			second.info(message);
		},
		warn: (message) => {
			first.warn(message);
			second.warn(message);
		},
		error: (message, error) => {
			first.error(message, error);
			second.error(message, error);
		},
	};
}

function nativeSystem(): DesktopSystem {
	return {
		platform: process.platform,
		env: process.env,
		home: homedir(),
		pid: process.pid,
		isAlive: (pid) => {
			try {
				process.kill(pid, 0);
				return true;
			} catch (error) {
				// The process exists but belongs to someone else.
				return (error as NodeJS.ErrnoException).code === "EPERM";
			}
		},
		fetch: (url, init) => fetch(url, init),
		spawn: (command) =>
			Bun.spawn(command, { stdio: ["ignore", "ignore", "ignore"], windowsHide: true }),
		sleep: (ms) => Bun.sleep(ms),
		now: () => new Date(),
		terminal: console,
		showFatal:
			process.platform === "win32"
				? windowsMessageBox
				: process.platform === "darwin"
					? showMacAlert
					: printFatal,
		tray: ({ trayWorkerEntry, logger }) =>
			process.platform === "win32"
				? windowsTray({ workerEntry: trayWorkerEntry, logger })
				: process.platform === "darwin"
					? macMenuBar()
					: undefined,
		onStopSignal: (stop) => {
			process.on("SIGTERM", stop);
			process.on("SIGINT", stop);
		},
		onCrash: (crash) => {
			process.on("uncaughtException", crash);
			process.on("unhandledRejection", crash);
		},
		exit: (code) => process.exit(code),
		boot,
		arch: process.arch,
		// Where the app really is: an update replaces that, never the read-only translocated copy.
		execPath: originalPath(process.execPath),
		unzip: async (zip, into) => {
			const unpacking = Bun.spawn(["ditto", "-x", "-k", zip, into], {
				stdio: ["ignore", "ignore", "pipe"],
			});
			if ((await unpacking.exited) !== 0) {
				throw new Error(
					`ditto couldn't unpack the update: ${await new Response(unpacking.stderr).text()}`,
				);
			}
		},
		relaunch: (executable, env) => {
			Bun.spawn([executable], {
				env: { ...process.env, ...env },
				stdio: ["ignore", "ignore", "ignore"],
				windowsHide: true,
			}).unref();
		},
	};
}

/** Runs the single-file build as an app on the OS it was built for. */
export function startDesktop(build: DesktopBuild): Promise<void> {
	return runDesktop(build, nativeSystem());
}

/**
 * The app's start, in the desktop spec's order: the data folder, the log, a running instance (which
 * gets the browser instead), the unpack, boot, then the lock file, the browser and the tray once
 * listening. Every stop path drains through `gracefulStop`, then removes the lock file and the tray.
 */
export async function runDesktop(build: DesktopBuild, system: DesktopSystem): Promise<void> {
	// Resolved here and passed to boot as its default, so everything names one folder.
	const folder = dataFolder(system);
	const { DATA_DIR: _, ...env } = system.env;
	const logPath = join(folder, LOG_FILE);
	const file = logFile(logPath, { env, now: system.now });
	const logger =
		system.platform === "linux" ? both(file, consoleLogger(env, system.terminal)) : file;
	const lockPath = join(folder, LOCK_FILE);
	const { platform, spawn } = system;

	system.onCrash((error) => {
		logger.error("ultrasonics stopped on an uncaught error:", error);
		system.exit(1);
	});
	/** Logged to the file only, since the default `showFatal` prints it to the terminal. */
	const fatal = (problem: string, error?: unknown) => {
		file.error(problem, error);
		const shown =
			error === undefined
				? problem
				: `${problem} ${error instanceof Error ? error.message : String(error)}`;
		system.showFatal(FATAL_TITLE, fatalMessage(shown, logPath));
		system.exit(1);
	};
	const openRunning = async () => {
		const url = await runningInstance(lockPath, system);
		if (url === undefined) return false;
		openBrowser(url, { platform, spawn, logger });
		logger.info(alreadyRunningLine(url));
		system.exit(0);
		return true;
	};

	// An update started this one: the app it replaced is still stopping, and its page is open.
	const replacing = Number(env[RESTARTED_FROM]);
	const restarted = Number.isInteger(replacing) && replacing > 0;
	delete env[RESTARTED_FROM];
	if (restarted) {
		for (
			let waited = 0;
			system.isAlive(replacing) && waited < RESTART_WAIT_MS;
			waited += RESTART_POLL_MS
		) {
			await system.sleep(RESTART_POLL_MS);
		}
	}

	if (await openRunning()) return;

	let app: Awaited<ReturnType<typeof unpackAppFiles>>;
	try {
		app = await unpackAppFiles(folder, build.app);
	} catch (error) {
		return fatal(`ultrasonics couldn't unpack its files into ${folder}:`, error);
	}

	const booting = system.boot({
		env: { ...env, ULTRASONICS_VERSION: build.version },
		registry: build.registry,
		logger,
		defaultDataDir: folder,
		// This computer only until the user opens it to the network (ADR-0045 §6).
		offersNetworkAccess: true,
		webRoot: app.web,
		migrationsFolder: app.migrations,
		executor: new WorkerExecutor({ cap: WORKER_CAP, workerEntry: build.workerEntry }),
		selfUpdater: desktopSelfUpdater({
			platform,
			arch: system.arch,
			execPath: system.execPath,
			unzip: system.unzip,
			fetch: system.fetch,
			logger,
			restartInto: (executable) => {
				restartWith = executable;
				setTimeout(() => void stop("update"), RESTART_DELAY_MS);
			},
		}),
	});
	let locked = false;
	let tray: Tray | undefined;
	/** The new release's executable, started as this one exits. */
	let restartWith: string | undefined;
	const stop = gracefulStop({
		booting,
		logger,
		exit: (code) => {
			if (locked) removeLock(lockPath);
			if (restartWith !== undefined)
				system.relaunch(restartWith, { [RESTARTED_FROM]: String(system.pid) });
			if (tray === undefined) return system.exit(code);
			void tray.stop().then(() => system.exit(code));
		},
	});
	system.onStopSignal(stop);

	let result: BootResult;
	try {
		result = await booting;
	} catch (error) {
		if (!isPortInUse(error)) return fatal("ultrasonics failed to start:", error);
		// A second launch may have raced the first to the port, before the first wrote its lock.
		await system.sleep(PORT_RECHECK_MS);
		if (await openRunning()) return;
		// The same coercion boot's configuration applies, which this value already passed.
		return fatal(portInUseMessage(Number(env.PORT ?? DEFAULT_PORT)));
	}
	if (!result.ok) return fatal(refusalMessage(result.problems));

	// 127.0.0.1, not localhost: Spotify and Google accept only it for a loopback redirect (ADR-0040).
	const url = `http://127.0.0.1:${result.server.port}/`;
	writeLock(lockPath, { pid: system.pid, url });
	locked = true;
	if (restarted) {
		await removeSetAside(platform, system.execPath).catch((error) =>
			logger.warn(`The copy the update set aside couldn't be removed: ${String(error)}`),
		);
	} else {
		openBrowser(url, { platform, spawn, logger });
	}
	tray = system.tray({ trayWorkerEntry: build.trayWorkerEntry, logger });
	tray?.start({ onOpen: () => openBrowser(url, { platform, spawn, logger }), onExit: stop });
}

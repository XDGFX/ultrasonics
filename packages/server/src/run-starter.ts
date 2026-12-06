import { type PluginExecutor, type RunQueue, runApplet } from "@ultrasonics/core";
import type { OpenDatabase, RunTrigger } from "@ultrasonics/db";
import type { PluginRegistry } from "@ultrasonics/plugin-sdk";
import type { RunNowResult } from "./api.ts";
import { createLocalAuthProvider } from "./auth/local-auth-provider.ts";
import type { PkceFlow } from "./auth/pkce-flow.ts";
import type { Catalogue } from "./catalogue.ts";
import type { Logger } from "./logger.ts";
import { operatorSettings } from "./operator-settings.ts";
import { pluginConfigDir } from "./plugin-config-dir.ts";
import type { RunHub } from "./run-hub.ts";

/** How long after a failed run ended its retry comes due (ADR-0037 §3). */
export const RETRY_DELAY_MS = 5 * 60_000;

/** The one further run a failed run has earned, held in memory until it comes due. */
interface PendingRetry {
	accountId: string;
	/** The failed run's id, and its trigger, which the retry records as its own (ADR-0018 §6). */
	retryOf: string;
	trigger: RunTrigger;
	/** Epoch milliseconds. */
	dueAt: number;
}

export interface RunStarterDeps {
	db: OpenDatabase;
	registry: PluginRegistry;
	catalogue: Catalogue;
	queue: RunQueue;
	hub: RunHub;
	/** The server's one PKCE flow, so concurrent runs share a refresh and its rotated token. */
	pkce: PkceFlow;
	dataDir: string;
	logger: Logger;
	executor: PluginExecutor;
	/** The app's clock, in epoch milliseconds, which a retry's due time is measured on. */
	now: () => number;
}

export interface RunStarter {
	/**
	 * Submits a run of one of the account's applets to the run queue, the one rule for every trigger
	 * (#110). `started` once its row exists, `queued` behind the applet's current run, or `undefined`
	 * when the applet is gone by the time it would start.
	 */
	submit(
		accountId: string,
		appletId: string,
		trigger: RunTrigger,
	): Promise<RunNowResult | undefined>;
	/**
	 * Starts every pending retry that has come due by `at`, for the scheduler's tick. A retry whose
	 * applet has a run in flight is dropped, since that run is the fresh attempt. Logs a retry that
	 * fails to start; never rejects.
	 */
	retryDue(at: number): Promise<void>;
	/** When the applet's pending retry comes due, in epoch milliseconds, if it has one. */
	retryAt(appletId: string): number | undefined;
	/**
	 * For shutdown: starts no more runs, so a queued one is lost as in a crash (ADR-0018 §4), and
	 * waits up to `graceMs` for the running ones to end before ending the rest as `interrupted`.
	 */
	drain(graceMs: number): Promise<void>;
}

export function createRunStarter(deps: RunStarterDeps): RunStarter {
	const { db, registry, catalogue, queue, hub, pkce, dataDir, logger, executor, now } = deps;
	const operator = operatorSettings(db);
	const active = new Set<Promise<void>>();
	/** Applets whose queued run absorbed a run now, which records only the first trigger. */
	const manualAbsorbed = new Set<string>();
	/** At most one pending retry per applet, by applet id. A restart loses them (ADR-0037 §4). */
	const retries = new Map<string, PendingRetry>();
	let draining = false;

	/**
	 * One run, from its row to its end on the row; `begun` learns its id, or that there is none.
	 * `waited` says the run was asked for before now, in the queue or as a pending retry, and
	 * `retryOf` names the failed run it retries.
	 */
	async function start(
		accountId: string,
		appletId: string,
		trigger: RunTrigger,
		waited: boolean,
		begun: (runId: string | undefined) => void,
		retryOf?: string,
	): Promise<void> {
		const runNow = manualAbsorbed.delete(appletId) || trigger === "manual";
		if (draining) {
			logger.info(`Dropped a queued run of applet ${appletId}: the server is stopping`);
			return begun(undefined);
		}
		const store = db.storeFor(accountId);
		const applet = await store.applets.get(appletId);
		// Run now always runs; a trigger that fired before the applet was disabled does not.
		if (waited && applet && !applet.enabled && !runNow) {
			logger.info(
				retryOf
					? `Applet ${appletId} was disabled before the retry of run ${retryOf}`
					: `Applet ${appletId} was disabled before its queued ${trigger} run`,
			);
			return begun(undefined);
		}
		const runId = applet && (await store.runs.start(appletId, trigger));
		if (!applet || !runId) {
			logger.info(`Applet ${appletId} was deleted before its queued run`);
			return begun(undefined);
		}
		// This run is the fresh attempt, whatever started it.
		retries.delete(appletId);
		begun(runId);
		// A run now is watched by whoever pressed it, and a retry is not retried (ADR-0037 §1).
		const retryable = trigger !== "manual" && retryOf === undefined;

		const journal = hub.open(runId, {
			checkpoint: (columns) => store.runs.checkpoint(runId, columns),
			finish: (status, columns) => store.runs.finish(runId, status, columns),
		});
		try {
			await runApplet({
				runId,
				applet: { id: applet.id, name: applet.name, definition: applet.definition },
				trigger,
				registry,
				executor,
				capabilities: {
					auth: await createLocalAuthProvider({
						accountId,
						db,
						operator,
						services: catalogue.services.keys(),
						pkce,
					}),
					persistentSettings: (plugin) => store.pluginSettings.get(plugin),
					configDir: (plugin) => pluginConfigDir(dataDir, accountId, plugin),
				},
				events: journal,
				...(retryOf ? { retryOf } : {}),
				...(retryable
					? {
							retryAfter: () => {
								if (draining) return undefined;
								retries.set(appletId, {
									accountId,
									retryOf: runId,
									trigger,
									dueAt: now() + RETRY_DELAY_MS,
								});
								return RETRY_DELAY_MS;
							},
						}
					: {}),
			});
		} catch (error) {
			// Plugin failures end the run themselves; this is the host failing, a lost key among them.
			logger.error(`Run ${runId} of applet ${appletId} failed outside its plugins`, error);
			await journal.fail();
		}
		await journal.closed;
	}

	async function submit(
		accountId: string,
		appletId: string,
		trigger: RunTrigger,
		retryOf?: string,
	): Promise<RunNowResult | undefined> {
		const { promise: begun, resolve, reject } = Promise.withResolvers<string | undefined>();
		// A queued run's id is awaited by nobody; its failure is logged below, not unhandled.
		begun.catch(() => {});
		// Read when the queue calls back: still false for a firing it starts during `submit`.
		let waited = retryOf !== undefined;
		const kind = queue.submit(appletId, trigger, (queued) => {
			const run = start(accountId, appletId, queued, waited, resolve, retryOf).catch((error) => {
				logger.error(`Starting a run of applet ${appletId} failed`, error);
				reject(error);
			});
			active.add(run);
			return run.finally(() => active.delete(run));
		});
		if (kind === "queued") {
			waited = true;
			if (trigger === "manual") manualAbsorbed.add(appletId);
			return { kind };
		}
		const runId = await begun;
		return runId === undefined ? undefined : { kind, runId };
	}

	return {
		submit: (accountId, appletId, trigger) => submit(accountId, appletId, trigger),

		async retryDue(at) {
			if (draining) return;
			for (const appletId of [...retries.keys()]) {
				// Read again each time: a run that started while an earlier retry did has dropped its own.
				const retry = retries.get(appletId);
				if (!retry || retry.dueAt > at) continue;
				retries.delete(appletId);
				// A run in flight is the fresh attempt, even in the moment before its row exists, so a
				// retry is never the queued run.
				if (queue.state(appletId) !== "idle") continue;
				try {
					await submit(retry.accountId, appletId, retry.trigger, retry.retryOf);
				} catch (error) {
					logger.error(
						`The retry of run ${retry.retryOf} of applet ${appletId} failed to start`,
						error,
					);
				}
			}
		},

		retryAt: (appletId) => retries.get(appletId)?.dueAt,

		async drain(graceMs) {
			draining = true;
			let timer: ReturnType<typeof setTimeout> | undefined;
			const graceOver = new Promise<"late">((resolve) => {
				timer = setTimeout(() => resolve("late"), graceMs);
			});
			const ended = Promise.all(active).then(() => "ended" as const);
			if ((await Promise.race([ended, graceOver])) === "late") {
				logger.warn(`Interrupting ${active.size} run(s) still going at shutdown`);
				await hub.interruptAll();
			}
			clearTimeout(timer);
		},
	};
}

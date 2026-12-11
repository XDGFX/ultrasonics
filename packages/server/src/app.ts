import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { serveStatic } from "@hono/bun";
import type { PluginExecutor, RunQueue } from "@ultrasonics/core";
import type { OpenDatabase } from "@ultrasonics/db";
import type { PluginRegistry } from "@ultrasonics/plugin-sdk";
import { Hono, type MiddlewareHandler } from "hono";
import {
	type InstanceInfo,
	UPDATE_CHECK_FIXED,
	UpdateCheckChange,
	type UpdateCheckResult,
	type UpdateCheckSetting,
	UpdateDismissal,
	UpdateInstallRequest,
	type UpdateInstallResult,
	type UpdateProgress,
	type V1ImportReport,
} from "./api.ts";
import type { AppEnv, ClientAddress } from "./app-env.ts";
import { appletRoutes } from "./applet-routes.ts";
import { PkceFlow } from "./auth/pkce-flow.ts";
import { authSourceRoutes } from "./auth-source-routes.ts";
import type { AuthSourceSetting } from "./auth-source-setting.ts";
import type { Catalogue } from "./catalogue.ts";
import type { Configuration } from "./configuration.ts";
import { requireJson } from "./cross-site.ts";
import { errorResponse, notFound } from "./error-response.ts";
import { hostCheck } from "./host-check.ts";
import type { Logger } from "./logger.ts";
import { type NetworkAccessSetting, networkAccessRoutes } from "./network-access.ts";
import { operatorSettings } from "./operator-settings.ts";
import { requestSourceMiddleware } from "./request-source.ts";
import { createRunHub } from "./run-hub.ts";
import { runRoutes } from "./run-routes.ts";
import { createRunStarter } from "./run-starter.ts";
import { createScheduler } from "./scheduler.ts";
import type { SelfUpdater } from "./self-updater.ts";
import { serviceRoutes } from "./service-routes.ts";
import { sessionMiddleware } from "./session-middleware.ts";
import { settingsRoutes } from "./settings-routes.ts";
import { triggerRoutes } from "./trigger-routes.ts";
import {
	canCheckForUpdates,
	createUpdateChecker,
	dailyCheckOn,
	installableRelease,
	noticeOf,
	type UpdateCheckOptions,
	updateNotice,
} from "./update-check.ts";
import { jsonBody } from "./validation.ts";
import { WEBHOOK_PATH, webhookRoute } from "./webhook-route.ts";

/** Where `packages/web` builds the UI, relative to this file in the repo and in the image. */
export const DEFAULT_WEB_ROOT = fileURLToPath(new URL("../../web/dist", import.meta.url));

export interface AppDeps {
	configuration: Pick<Configuration, "dataDir" | "updateCheck" | "docker">;
	/** The auth source setting boot opened, which every request reads and the API changes. */
	authSource: AuthSourceSetting;
	db: OpenDatabase;
	/** The network access choice, when this build offers it (ADR-0045 §6). */
	networkAccess?: NetworkAccessSetting;
	/** The server listens only on loopback, so a request naming another `Host` is refused. */
	loopbackOnly?: boolean;
	/** The registry the catalogue was loaded from; the runner loads plugins through it. */
	registry: PluginRegistry;
	catalogue: Catalogue;
	/** What `runningVersion` read at boot, for `GET /api/instance`. */
	version: string;
	/** The one run queue for the whole server: run now, the scheduler and the webhook (#110). */
	queue: RunQueue;
	clientAddress: ClientAddress;
	logger: Logger;
	/** The built UI; absent or missing on disk, only the API is served. */
	webRoot?: string;
	/** Where every run's plugin handlers run: one for the whole server, so its worker cap is shared. */
	executor: PluginExecutor;
	/** The server's one PKCE flow; the real services' when absent, a fake's in tests. */
	pkce?: PkceFlow;
	/** How long the test after an OAuth connect may take; a short one in tests. */
	connectTestTimeoutMs?: number;
	/** Where and when the update check asks; GitHub's release list, daily, when absent. */
	updateCheck?: UpdateCheckOptions;
	/** How the build replaces itself with a newer release; only the desktop app has one (ADR-0047). */
	selfUpdater?: SelfUpdater;
	/**
	 * Epoch milliseconds, for the schedule, the scheduler and the run hub's checkpoints and end
	 * events; `Date.now` when absent.
	 */
	now?: () => number;
}

/**
 * The whole HTTP surface as one Hono app, built from its dependencies so tests drive it in-process
 * with `app.request()` (ADR-0024), the scheduler, unstarted, that fires runs beside it, the run
 * starter they share, which shutdown drains, and the update checker, unstarted, when this install
 * checks.
 */
export async function createApp(deps: AppDeps) {
	const { configuration, db, registry, catalogue, queue, logger } = deps;
	const pkce = deps.pkce ?? new PkceFlow();
	const now = deps.now ?? Date.now;
	const hub = createRunHub({ logger, now });
	const runs = createRunStarter({
		db,
		registry,
		catalogue,
		queue,
		hub,
		pkce,
		dataDir: configuration.dataDir,
		logger,
		executor: deps.executor,
		now,
	});
	const operator = operatorSettings(db);
	const session = await sessionMiddleware({
		db,
		operator,
		logger,
		now,
	});
	const checksForUpdates = canCheckForUpdates({
		// Self-hosted on either source, so a later switch never changes whether it checks.
		authSource: deps.authSource.current().source,
		version: deps.version,
	});
	const dailyCheck = async (): Promise<UpdateCheckSetting> => ({
		on: dailyCheckOn(configuration.updateCheck, await operator.dailyUpdateCheck()),
		fixed: configuration.updateCheck !== undefined,
	});
	// Its own timer, not the scheduler's tick, which waits for each tick to finish.
	const updateChecker = checksForUpdates
		? createUpdateChecker({
				running: deps.version,
				operator,
				logger,
				now,
				daily: async () => (await dailyCheck()).on,
				...deps.updateCheck,
			})
		: undefined;
	/** Answers 404 before the body is read on an install that can't check, so it stores nothing. */
	const ifChecking: MiddlewareHandler<AppEnv> = (_, next) =>
		updateChecker ? next() : notFound("The update check");

	const api = new Hono<AppEnv>()
		.use(requireJson)
		.use(session)
		// Reads what the last check stored: no request path ever asks GitHub.
		.get("/instance", async (c) =>
			c.json({
				// Shown only while anyone who reaches the install gets in (ADR-0015 §6).
				exposure:
					c.var.authSource.source === "bootstrapped" ? ((await operator.exposure()) ?? null) : null,
				version: deps.version,
				updateCheck: checksForUpdates && (await dailyCheck()).on,
				update: checksForUpdates
					? updateNotice(
							await operator.updateCheckRecord(),
							await operator.dismissedUpdate(),
							deps.version,
						)
					: null,
				updates: deps.selfUpdater ? "in-app" : configuration.docker ? "docker" : null,
			} satisfies InstanceInfo),
		)
		.get("/instance/update-check", async (c) => c.json(updateChecker ? await dailyCheck() : null))
		.put("/instance/update-check", ifChecking, jsonBody(UpdateCheckChange), async (c) => {
			const { on } = c.req.valid("json");
			const current = await dailyCheck();
			if (current.fixed) {
				if (on === current.on) return c.json(current);
				return c.json({ issues: [{ path: ["on"], message: UPDATE_CHECK_FIXED }] }, 422);
			}
			await operator.setDailyUpdateCheck(on);
			return c.json(await dailyCheck());
		})
		// Asked for, so it runs with the daily check off (ADR-0046 §3).
		.post("/instance/update/check", ifChecking, async (c) => {
			const outcome = await updateChecker?.check();
			const result: UpdateCheckResult =
				outcome === undefined
					? { ok: false, message: "This install can't check for updates." }
					: outcome.ok
						? { ok: true, update: outcome.latest ? noticeOf(outcome.latest) : null }
						: outcome;
			return c.json(result);
		})
		.get("/instance/update/progress", (c) =>
			checksForUpdates && deps.selfUpdater
				? c.json(deps.selfUpdater.progress() satisfies UpdateProgress)
				: notFound("Updating in the app"),
		)
		.post(
			"/instance/update/install",
			// Before the body is read: only a build that can replace itself, and that checks, installs.
			(_, next) =>
				checksForUpdates && deps.selfUpdater ? next() : notFound("Updating in the app"),
			jsonBody(UpdateInstallRequest),
			async (c) => {
				// The release the check stored, never one the browser names: its version must agree.
				const release = installableRelease(await operator.updateCheckRecord(), deps.version);
				const result: UpdateInstallResult =
					release === undefined || release.version !== c.req.valid("json").version
						? {
								ok: false,
								message:
									"That release is no longer the one on offer. Reload to see the current one.",
							}
						: ((await deps.selfUpdater?.install(release)) ?? {
								ok: false,
								message: "Updating in the app isn't available.",
							});
				return c.json(result);
			},
		)
		.post("/instance/update/dismiss", ifChecking, jsonBody(UpdateDismissal), async (c) => {
			await operator.dismissUpdate(c.req.valid("json").version);
			return c.body(null, 204);
		})
		.route("/instance/auth-source", authSourceRoutes(deps.authSource))
		.route("/instance/network-access", networkAccessRoutes(deps.networkAccess))
		.delete("/instance/exposure", async (c) => {
			await operator.dismissExposure();
			return c.body(null, 204);
		})
		.get("/instance/v1-import", async (c) => {
			const marker = await operator.v1Import();
			if (!marker) return c.json(null);
			const { importedAt, report, dismissed } = marker;
			return c.json({ importedAt, ...report, dismissed } satisfies V1ImportReport);
		})
		.post("/instance/v1-import/dismiss", async (c) => {
			if (!(await operator.dismissV1Import())) notFound("The v1 import");
			return c.body(null, 204);
		})
		.get("/plugins", (c) => c.json(catalogue.info))
		.route("/applets", appletRoutes({ db, catalogue, queue, runs, now }))
		.route("/applets", triggerRoutes({ db, now }))
		.route("/runs", runRoutes({ db, hub }))
		.route("/settings", settingsRoutes({ db, catalogue, dataDir: configuration.dataDir, logger }))
		.route(
			"/services",
			serviceRoutes({
				db,
				catalogue,
				dataDir: configuration.dataDir,
				logger,
				pkce,
				...(deps.connectTestTimeoutMs === undefined
					? {}
					: { connectTestTimeoutMs: deps.connectTestTimeoutMs }),
			}),
		);

	const app = new Hono<AppEnv>()
		// First, so a foreign `Host` is refused before the session or the webhook sees it.
		.use(hostCheck(deps.loopbackOnly ?? false))
		.use(requestSourceMiddleware(deps.clientAddress, deps.authSource))
		// Before `/api`, so a webhook answers before the session and JSON middleware can run: its
		// token is its only credential, and it takes any content type (ADR-0018 §5).
		.route(WEBHOOK_PATH, webhookRoute({ db, runs, logger }))
		.route("/api", api)
		.all("/api/*", () => notFound("That API route"));
	app.onError(errorResponse(logger));

	const webRoot = deps.webRoot ?? DEFAULT_WEB_ROOT;
	if (existsSync(join(webRoot, "index.html"))) {
		// The SPA owns every other path, including the OAuth return at `/services/:service`.
		app.use("*", serveStatic({ root: webRoot }));
		app.get("*", serveStatic({ root: webRoot, path: "index.html" }));
	} else {
		logger.warn(
			`No built UI at ${webRoot}; serving the API only. Run \`bun run build\` in packages/web.`,
		);
	}
	// Built here because it submits through the same run starter as run now and the webhook.
	const scheduler = createScheduler({ db, runs, now, logger });
	return { app, scheduler, runs, updateChecker };
}

export type App = Awaited<ReturnType<typeof createApp>>["app"];

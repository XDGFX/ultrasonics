import type { OpenDatabase } from "@ultrasonics/db";
import { isAuthFailure, issuesOf, type Service, type TestResult } from "@ultrasonics/plugin-sdk";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import {
	type ConfigureResult,
	type ConnectOutcome,
	JsonBody,
	OAuthCallback,
	type RedirectUri,
	ServiceParams,
	type ServiceStatus,
} from "./api.ts";
import type { AppEnv } from "./app-env.ts";
import { createLocalAuthProvider } from "./auth/local-auth-provider.ts";
import { ConnectRefusedError, type PkceFlow } from "./auth/pkce-flow.ts";
import type { Catalogue, CatalogueService } from "./catalogue.ts";
import { notFound } from "./error-response.ts";
import type { Logger } from "./logger.ts";
import { operatorSettings } from "./operator-settings.ts";
import { runPluginTest, storedPersistent, type TestablePlugin } from "./plugin-test.ts";
import { requestOrigin } from "./request-source.ts";
import { jsonBody, pathParams } from "./validation.ts";

export interface ServiceRouteDeps {
	db: OpenDatabase;
	catalogue: Catalogue;
	dataDir: string;
	logger: Logger;
	pkce: PkceFlow;
	/** How long the test after an OAuth connect may take; {@link CONNECT_TEST_TIMEOUT_MS} when absent. */
	connectTestTimeoutMs?: number;
}

/** The wizard waits on the test after an OAuth connect, so it gets an answer by then (#325). */
export const CONNECT_TEST_TIMEOUT_MS = 30_000;

/** Service auth: status, requirements, the operator's client, token test-and-save, and OAuth. */
export function serviceRoutes(deps: ServiceRouteDeps) {
	const { db, catalogue, dataDir, logger, pkce } = deps;
	const connectTestTimeoutMs = deps.connectTestTimeoutMs ?? CONNECT_TEST_TIMEOUT_MS;
	const operator = operatorSettings(db);
	const providerFor = (accountId: string, origin?: string) =>
		createLocalAuthProvider({
			accountId,
			db,
			operator,
			services: catalogue.services.keys(),
			pkce,
			...(origin === undefined ? {} : { origin }),
		});
	const serviceOf = (service: Service): CatalogueService =>
		catalogue.services.get(service) ?? notFound(`A plugin using the service ${service}`);
	/** The service's declared spec, and the provider bound to the session's account. */
	const bound = async (service: Service, accountId: string) => ({
		...serviceOf(service),
		provider: await providerFor(accountId),
	});

	/**
	 * Runs the first declaring plugin's `test()` with the candidate credentials, before anything is
	 * stored (spec #134, decision 3). A throw from the test means the plugin is broken: a `500` naming
	 * it. The candidate is asked for only when there is a test to run, and may reject on its own.
	 */
	const testCandidate = async (
		accountId: string,
		service: CatalogueService,
		candidate: () => Promise<unknown>,
	): Promise<TestResult | undefined> => {
		const tester = service.usedBy
			.map((name) => catalogue.plugins.get(name))
			.find((plugin): plugin is TestablePlugin => !!plugin?.test);
		if (!tester) return undefined;
		const persistent = await storedPersistent(db, accountId, tester);
		if (!persistent.success) {
			return {
				ok: false,
				code: "misconfigured",
				message: `Fix ${tester.name}'s settings before connecting: ${issuesOf(persistent.error)
					.map((issue) => issue.message)
					.join("; ")}`,
			};
		}
		const credentials = await candidate();
		return runPluginTest(
			{ dataDir, logger },
			accountId,
			tester,
			persistent.data,
			async () => credentials,
		);
	};

	/**
	 * Why the declaring plugin's test refused a grant just completed, or `undefined` when it passed
	 * or there is no test. A test that throws, or is still running at the timeout, refuses it too, so
	 * the wizard always gets an answer, as does a grant the provider won't hand out.
	 */
	const connectTestFailure = async (
		accountId: string,
		service: CatalogueService,
		credentials: () => Promise<unknown>,
	): Promise<string | undefined> => {
		const timedOut = Promise.withResolvers<string>();
		const timer = setTimeout(() => {
			logger.warn(
				`The ${service.spec.service} connection test ran past ${connectTestTimeoutMs} ms`,
			);
			timedOut.resolve(
				`The ${service.spec.service} connection test didn't finish within ${connectTestTimeoutMs / 1000} seconds; connect again`,
			);
		}, connectTestTimeoutMs);
		try {
			return await Promise.race([
				testCandidate(accountId, service, credentials).then((tested) =>
					tested && !tested.ok ? tested.message : undefined,
				),
				timedOut.promise,
			]);
		} catch (error) {
			// A broken plugin, which runPluginTest has logged, or a grant the provider won't hand out.
			if (error instanceof HTTPException || isAuthFailure(error)) return error.message;
			throw error;
		} finally {
			clearTimeout(timer);
		}
	};

	return new Hono<AppEnv>()
		.get("/", async (c) => {
			const provider = await providerFor(c.var.session.accountId);
			const statuses: ServiceStatus[] = [];
			for (const [service, declared] of catalogue.services) {
				statuses.push({
					service,
					flow: declared.spec.flow,
					status: await provider.status(declared.spec),
					usedBy: [...declared.usedBy],
				});
			}
			return c.json(statuses);
		})
		.get("/:service/requirements", pathParams(ServiceParams), async (c) => {
			const { spec, provider } = await bound(c.req.valid("param").service, c.var.session.accountId);
			return c.json(provider.requirements(spec));
		})
		.get("/:service/redirect-uri", pathParams(ServiceParams), async (c) => {
			const { spec, provider } = await bound(c.req.valid("param").service, c.var.session.accountId);
			return c.json({
				redirectUri: provider.redirectUri(spec, requestOrigin(c)),
			} satisfies RedirectUri);
		})
		.get("/:service/client-form", pathParams(ServiceParams), async (c) => {
			const { spec, provider } = await bound(c.req.valid("param").service, c.var.session.accountId);
			return c.json(provider.clientForm(spec));
		})
		.put("/:service/client", pathParams(ServiceParams), jsonBody(JsonBody), async (c) => {
			const { spec, provider } = await bound(c.req.valid("param").service, c.var.session.accountId);
			const issues = await provider.registerClient(spec, c.req.valid("json"));
			return issues.length > 0 ? c.json({ issues }, 422) : c.body(null, 204);
		})
		.post("/:service/configure", pathParams(ServiceParams), jsonBody(JsonBody), async (c) => {
			const { accountId } = c.var.session;
			const declared = serviceOf(c.req.valid("param").service);
			const { spec } = declared;
			if (spec.flow !== "token") {
				return c.json({ message: `${spec.service} does not take pasted credentials` }, 400);
			}
			const parsed = spec.fields.safeParse(c.req.valid("json"));
			if (!parsed.success) {
				const invalid: ConfigureResult = { kind: "invalid", issues: issuesOf(parsed.error) };
				return c.json(invalid, 422);
			}
			const tested = await testCandidate(accountId, declared, async () => parsed.data);
			if (tested && !tested.ok) {
				const failed: ConfigureResult = { kind: "test-failed", message: tested.message };
				return c.json(failed);
			}
			const provider = await providerFor(accountId);
			await provider.configure(spec, c.req.valid("json"));
			const saved: ConfigureResult = { kind: "saved" };
			return c.json(saved);
		})
		.post("/:service/begin", pathParams(ServiceParams), async (c) => {
			const { spec } = serviceOf(c.req.valid("param").service);
			const provider = await providerFor(c.var.session.accountId, requestOrigin(c));
			return c.json(await provider.begin(spec));
		})
		.post("/:service/complete", pathParams(ServiceParams), jsonBody(OAuthCallback), async (c) => {
			const { accountId } = c.var.session;
			const { provider, ...declared } = await bound(c.req.valid("param").service, accountId);
			const { spec } = declared;
			const grants = db.storeFor(accountId).credentials;
			const earlier = await grants.get(spec.service);
			try {
				await provider.complete(spec, c.req.valid("json"));
			} catch (error) {
				if (!(error instanceof ConnectRefusedError)) throw error;
				return c.json({ kind: "failed", message: error.message } satisfies ConnectOutcome);
			}
			// `complete` has stored the grant, so a refusal puts back what was there before, as a failed
			// token test stores nothing, unless a later connect or refresh has replaced it since.
			const completed = await grants.get(spec.service);
			const restore = async () => {
				if (!completed) return;
				if (earlier) {
					await grants.putIfUnchanged(spec.service, completed, earlier.document, earlier.expiresAt);
					return;
				}
				const current = await grants.get(spec.service);
				if (current && Bun.deepEquals(current, completed, true)) await grants.remove(spec.service);
			};
			let failure: string | undefined;
			try {
				failure = await connectTestFailure(accountId, declared, () => provider.resolve(spec));
			} catch (error) {
				await restore();
				throw error;
			}
			if (failure === undefined) return c.json({ kind: "connected" } satisfies ConnectOutcome);
			await restore();
			return c.json({ kind: "failed", message: failure } satisfies ConnectOutcome);
		});
}

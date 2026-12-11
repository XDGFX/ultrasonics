import {
	type AuthRequirement,
	type AuthSpec,
	Component,
	issuesOf,
	type Mode,
	type Service,
	type SettingsSchema,
	toFormSchema,
	type ValidationIssue,
	withMeta,
} from "@ultrasonics/plugin-sdk";
import { UPDATE_CHECK_FIXED } from "@ultrasonics/server/api";
import { z } from "zod";
import {
	type ApiClient,
	ApiError,
	type Applet,
	type AppletDraft,
	type AppletListing,
	type AuthSourceSettings,
	type CheckResult,
	type Exposure,
	type NetworkAccess,
	type PluginInfo,
	type RunNowResult,
	RunStreamError,
	type RunSummary,
	type SaveResult,
	type ServiceStatus,
	type UpdateCheckResult,
	type UpdateCheckSetting,
	type UpdateInstallResult,
	type UpdateNotice,
	type UpdateProgress,
	type V1ImportReport,
} from "./api-client.ts";
import { type RunScript, type ScriptedRun, scriptedRun } from "./scripted-run.ts";

/** A stream that fails at once, as the browser's does for an unknown run. */
const refused = (id: string): AsyncIterable<never> => ({
	[Symbol.asyncIterator]: () => ({
		next: () =>
			Promise.reject(
				new RunStreamError("closed", `The event stream of run ${id} closed before its end`),
			),
	}),
});

/** A plugin as the fake holds it: Zod schemas, which the fake serves through `toFormSchema`. */
export interface FakePlugin {
	name: string;
	description: string;
	version: string;
	mode: Mode[];
	auth?: AuthSpec;
	persistentSettings?: SettingsSchema;
	instanceSettings: Partial<Record<Component, SettingsSchema>>;
	/** The plugin's `test()`, given its parsed persistent settings. */
	test?: (persistent: unknown) => CheckResult;
}

export type FakeApplet = Applet & Partial<Pick<AppletListing, "state" | "lastRun" | "nextRunAt">>;

export interface FakeSeed {
	plugins: FakePlugin[];
	exposure?: Exposure;
	/** The version the server reports; an unstamped build's `0.0.0-dev` when absent. */
	version?: string;
	/** Whether the install can check for updates; it can't when absent, as for an unstamped build. */
	updateCheck?: boolean;
	/** The daily check's switch while `updateCheck` is on; on and not fixed when absent. */
	updateCheckSetting?: UpdateCheckSetting;
	/** What check now answers; up to date when absent. A find becomes the update notice. */
	checkResult?: UpdateCheckResult;
	/** The newer release the update check found, reported only while `updateCheck` is on. */
	update?: UpdateNotice;
	/** How the install takes an update; none when absent. */
	updates?: "in-app" | "docker";
	/** What installing the update answers; it succeeds, and the fake restarts on the new version, when absent. */
	installResult?: UpdateInstallResult;
	/** Installing answers once this settles, and reports `installProgress` until then. */
	installWaitsFor?: Promise<unknown>;
	installProgress?: UpdateProgress;
	/** The v1 import's report; no import ran when absent. */
	v1Import?: V1ImportReport;
	/** The auth source in effect; the server's no-row default when absent. */
	authSource?: AuthSourceSettings;
	/** Issues every auth source save is refused with, as the server's checks would answer. */
	authSourceRefusal?: ValidationIssue[];
	/** Network access as the build offers it; `null`, a build that doesn't offer it, when absent. */
	networkAccess?: NetworkAccess | null;
	/** Issues every network access save is refused with, as the server's checks would answer. */
	networkAccessRefusal?: ValidationIssue[];
	applets?: FakeApplet[];
	grants?: Partial<Record<Service, ServiceStatus["status"]>>;
	/** Stored persistent settings by plugin name, which need not parse. */
	settings?: Record<string, unknown>;
	runs?: (RunSummary & RunScript)[];
	/** What run now plays for each applet, by applet id; a run without a script never ends. */
	runScripts?: Record<string, RunScript>;
	/** A token service whose test fails with this message after its fields validate. */
	testFailures?: Partial<Record<Service, string>>;
	/** `oauth2*` services whose operator has not registered an app. */
	unregisteredClients?: Service[];
	/**
	 * The redirect URI a service's provider chooses; when absent, the dev server's own origin, or its
	 * loopback address for a service that redirects only there.
	 */
	redirectUris?: Partial<Record<Service, string>>;
}

/** A client ID the `oauth2-pkce` client form accepts: 32 hex characters, as Spotify's are. */
export const EXAMPLE_CLIENT_ID = "0123456789abcdef0123456789abcdef";

/** Shaped like the server's endpoint table: services that redirect to loopback, unregistered. */
const loopbackOnly = new Set<Service>(["youtube"]);

/** Shaped like the server's `clientForms`: one form per service, a client ID and its copy. */
const clientForms: Partial<Record<Service, z.ZodObject>> = {
	spotify: z.object({
		clientId: withMeta(z.string().regex(/^[0-9a-f]{32}$/), {
			title: "client id",
			description: "from your app's page on the service's developer dashboard",
		}),
	}),
	// The server's Tidal form carries its terms notice as the form's own warning.
	tidal: withMeta(
		z.object({
			clientId: withMeta(
				z
					.string()
					.trim()
					.regex(/^\S{1,128}$/),
				{ title: "client id" },
			),
		}),
		{
			description:
				"Register an app at developer.tidal.com/dashboard. Add the redirect URI above to it and tick these scopes: playlists.read, playlists.write, collection.read, search.read, user.read. Then paste its client ID here. ultrasonics never asks for the client secret.",
			warning:
				"Tidal's Developer Guidelines prohibit \"enabling the transfer of data to another service\" without Tidal's written approval, and its Developer Terms allow non-commercial use only. Syncing playlists between Tidal and another service is that transfer. The app you register is yours, and you accept Tidal's terms for it yourself. Read the guidelines first: developer.tidal.com/documentation/guidelines/guidelines-developer-guidelines",
		},
	),
	// The server's YouTube form asks for Google's client secret too, drawn as a password input.
	youtube: z.object({
		clientId: withMeta(
			z
				.string({ error: "Paste your client's ID" })
				.regex(
					/^\S+\.apps\.googleusercontent\.com$/,
					"A Google client ID ends .apps.googleusercontent.com",
				),
			{
				title: "client id",
				description:
					"In Google Cloud, create a project with its audience set to Personal, enable YouTube Data API v3, then create an OAuth client of type Desktop app.",
			},
		),
		clientSecret: withMeta(z.string({ error: "Paste your client's secret" }).trim().min(1), {
			title: "client secret",
			description: "Google shows this once, when you create the client.",
			secret: true,
		}),
	}),
};

function clientFormOf(service: Service): z.ZodObject {
	const form = clientForms[service];
	if (!form) throw new ApiError(501, `The fake has no client form for ${service}`);
	return form;
}

function formSchema(schema: z.ZodType, options: { auth?: boolean } = {}) {
	const result = toFormSchema(schema, options);
	if (!result.ok) {
		throw new Error(`A fake plugin's schema is not renderable: ${JSON.stringify(result.issues)}`);
	}
	return result.jsonSchema;
}

function pluginInfo(plugin: FakePlugin): PluginInfo {
	const instanceSettings: PluginInfo["instanceSettings"] = {};
	for (const [component, schema] of Object.entries(plugin.instanceSettings)) {
		instanceSettings[component as Component] = formSchema(schema);
	}
	return {
		name: plugin.name,
		description: plugin.description,
		version: plugin.version,
		components: Object.keys(plugin.instanceSettings) as Component[],
		mode: plugin.mode,
		...(plugin.auth ? { service: plugin.auth.service } : {}),
		...(plugin.persistentSettings
			? { persistentSettings: formSchema(plugin.persistentSettings) }
			: {}),
		instanceSettings,
		checkable: !!plugin.test && !plugin.auth,
	};
}

const neverRun = { state: "idle", lastRun: null, nextRunAt: null } as const;

/** Drives the fake's scripted runs from a test. */
export interface ScriptControl {
	advance(runId: string, count?: number): void;
	drop(runId: string): void;
	connections(runId: string): number;
	open(runId: string): number;
}

/** An in-memory `ApiClient` for tests and the fake-backed dev server. */
export function createFakeApi(seed: FakeSeed): ApiClient & { scripts: ScriptControl } {
	const plugins = new Map(seed.plugins.map((plugin) => [plugin.name, plugin]));
	const catalogue = seed.plugins.map(pluginInfo);
	const applets = new Map<string, AppletListing>(
		(seed.applets ?? []).map((applet) => [applet.id, { ...neverRun, ...applet }]),
	);
	const settings = new Map(Object.entries(seed.settings ?? {}));
	let exposure = seed.exposure;
	const updateCheck = seed.updateCheck ?? false;
	let update = updateCheck ? seed.update : undefined;
	let dailyCheck: UpdateCheckSetting = structuredClone(seed.updateCheckSetting) ?? {
		on: true,
		fixed: false,
	};
	let running = seed.version ?? "0.0.0-dev";
	let installing = false;
	const v1Import = seed.v1Import && { ...seed.v1Import };
	let authSource: AuthSourceSettings = structuredClone(seed.authSource) ?? {
		source: "bootstrapped",
		trustedProxies: [],
		proxyUserHeader: "Remote-User",
		fixed: { source: false, trustedProxies: false, proxyUserHeader: false },
	};
	let networkAccess = structuredClone(seed.networkAccess) ?? null;
	const grants = new Map(Object.entries(seed.grants ?? {})) as Map<
		Service,
		ServiceStatus["status"]
	>;
	const runs = new Map<string, RunSummary>();
	const scripts = new Map<string, ScriptedRun>();
	const unregistered = new Set(seed.unregisteredClients);
	let nextId = 1;

	const startRun = (summary: RunSummary, script: RunScript, startedNow: boolean) => {
		runs.set(summary.id, summary);
		const run = scriptedRun(
			script,
			(end) => {
				summary.status = end.status;
				summary.finishedAt = end.at;
				const applet = applets.get(summary.appletId);
				if (!applet || applet.lastRun?.id !== summary.id) return;
				applet.lastRun.status = end.status;
				const queued = applet.state === "queued";
				applet.state = "idle";
				// Queue depth one: the absorbed firings run once the current run ends.
				if (queued) runNow(applet);
			},
			startedNow ? summary.startedAt : undefined,
		);
		scripts.set(summary.id, run);
		run.start();
	};

	const runNow = (applet: AppletListing): RunNowResult => {
		if (applet.state !== "idle") {
			applet.state = "queued";
			return { kind: "queued" };
		}
		const runId = `run-${nextId++}`;
		const startedAt = Date.now();
		applet.state = "running";
		applet.lastRun = { id: runId, status: "running", at: startedAt };
		const summary: RunSummary = {
			id: runId,
			appletId: applet.id,
			trigger: "manual",
			status: "running",
			startedAt,
			finishedAt: null,
		};
		startRun(summary, seed.runScripts?.[applet.id] ?? { events: [] }, true);
		return { kind: "started", runId };
	};

	for (const { events, pace, failAfter, ...summary } of seed.runs ?? []) {
		const script = {
			events,
			...(pace ? { pace } : {}),
			...(failAfter !== undefined ? { failAfter } : {}),
		};
		startRun({ ...summary }, script, false);
	}

	const script = (runId: string): ScriptedRun => {
		const run = scripts.get(runId);
		if (!run) throw new Error(`No run ${runId}`);
		return run;
	};

	const authSpec = (service: Service): AuthSpec => {
		const spec = seed.plugins.find((plugin) => plugin.auth?.service === service)?.auth;
		if (!spec) throw new Error(`No fake plugin uses ${service}`);
		return spec;
	};

	const checkDraft = (draft: AppletDraft): ValidationIssue[] => {
		const issues: ValidationIssue[] =
			draft.name.trim() === "" ? [{ path: ["name"], message: "An applet needs a name" }] : [];
		for (const component of Component.options) {
			for (const [index, slot] of draft.definition[component].entries()) {
				const path = [component, index];
				const schema = plugins.get(slot.plugin)?.instanceSettings[component];
				if (!schema) {
					issues.push({ path, message: `${slot.plugin} is not a plugin for ${component}` });
					continue;
				}
				const parsed = schema.safeParse(slot.settings);
				if (!parsed.success) issues.push(...issuesOf(parsed.error, [...path, "settings"]));
			}
		}
		return issues;
	};

	const save = (id: string, draft: AppletDraft): SaveResult<Applet> => {
		const issues = checkDraft(draft);
		if (issues.length > 0) return { ok: false, issues };
		const existing = applets.get(id);
		const listing: AppletListing = {
			...neverRun,
			schedule: null,
			hasWebhook: false,
			...existing,
			...structuredClone(draft),
			id,
		};
		applets.set(id, listing);
		return { ok: true, value: appletOf(listing) };
	};

	const existing = (id: string): AppletListing => {
		const applet = applets.get(id);
		if (!applet) throw new Error(`No applet ${id}`);
		return applet;
	};

	return {
		instance: async () => ({
			exposure: exposure ?? null,
			version: running,
			updateCheck: updateCheck && dailyCheck.on,
			update: update ?? null,
			updates: seed.updates ?? null,
		}),
		dismissExposure: async () => {
			exposure = undefined;
		},
		dismissUpdate: async (version) => {
			if (!updateCheck) throw new ApiError(404, "The update check was not found");
			// The server hides a release no newer than the dismissed one; the fake offers only one.
			if (update?.version === version) update = undefined;
		},
		installUpdate: async (version) => {
			if (!updateCheck || seed.updates !== "in-app")
				throw new ApiError(404, "Updating in the app was not found");
			if (update?.version !== version)
				return { ok: false, message: "That release is no longer the one on offer." };
			installing = true;
			await seed.installWaitsFor;
			installing = false;
			const result = seed.installResult ?? { ok: true };
			if (result.ok) {
				running = update.version;
				update = undefined;
			}
			return result;
		},
		updateProgress: async () => (installing ? (seed.installProgress ?? null) : null),
		v1Import: {
			get: async () => (v1Import ? { ...v1Import } : null),
			dismiss: async () => {
				if (!v1Import) throw new ApiError(404, "The v1 import was not found");
				v1Import.dismissed = true;
			},
		},
		authSource: {
			get: async () => structuredClone(authSource),
			save: async (change) => {
				if (seed.authSourceRefusal) {
					return { ok: false, issues: structuredClone(seed.authSourceRefusal) };
				}
				const {
					source = authSource.source,
					trustedProxies = authSource.trustedProxies,
					proxyUserHeader = authSource.proxyUserHeader,
				} = change;
				authSource = {
					...authSource,
					source,
					trustedProxies: [...trustedProxies],
					proxyUserHeader,
				};
				return { ok: true, value: structuredClone(authSource) };
			},
		},
		updateCheck: {
			get: async () => (updateCheck ? structuredClone(dailyCheck) : null),
			save: async ({ on }) => {
				if (!updateCheck) throw new ApiError(404, "The update check was not found");
				if (dailyCheck.fixed && on !== dailyCheck.on) {
					return { ok: false, issues: [{ path: ["on"], message: UPDATE_CHECK_FIXED }] };
				}
				dailyCheck = { ...dailyCheck, on };
				return { ok: true, value: structuredClone(dailyCheck) };
			},
			now: async () => {
				if (!updateCheck) throw new ApiError(404, "The update check was not found");
				const result = structuredClone(seed.checkResult) ?? { ok: true, update: null };
				if (result.ok) update = result.update ?? undefined;
				return result;
			},
		},
		networkAccess: {
			get: async () => structuredClone(networkAccess),
			save: async ({ open }) => {
				if (!networkAccess) throw new ApiError(404, "Network access was not found");
				if (seed.networkAccessRefusal) {
					return { ok: false, issues: structuredClone(seed.networkAccessRefusal) };
				}
				// What it listens on changes only at the next start.
				networkAccess = { ...networkAccess, open };
				return { ok: true, value: structuredClone(networkAccess) };
			},
		},
		plugins: async () => structuredClone(catalogue),
		applets: {
			list: async () => structuredClone([...applets.values()]),
			get: async (id) => appletOf(existing(id)),
			create: async (draft) => save(`applet-${nextId++}`, draft),
			update: async (id, draft) => save(existing(id).id, draft),
			delete: async (id) => {
				applets.delete(id);
				for (const run of runs.values()) if (run.appletId === id) runs.delete(run.id);
			},
			runNow: async (id) => runNow(existing(id)),
		},
		triggers: {
			setSchedule: async (appletId, schedule) => {
				const applet = existing(appletId);
				applet.schedule = schedule ? structuredClone(schedule) : null;
				return { ok: true, value: appletOf(applet) };
			},
			generateWebhook: async (appletId) => {
				existing(appletId).hasWebhook = true;
				return { url: `http://localhost:5173/api/hooks/${webhookToken()}` };
			},
			removeWebhook: async (appletId) => {
				existing(appletId).hasWebhook = false;
			},
		},
		runs: {
			get: async (id) => {
				const run = runs.get(id);
				if (!run) throw new ApiError(404, `No run ${id}`);
				return structuredClone(run);
			},
			events: (id, signal) => {
				// The server answers an unknown run's stream with a `404`, and the browser gives up.
				if (!scripts.has(id)) return refused(id);
				return script(id).follow(signal);
			},
		},
		scripts: {
			advance: (runId, count) => script(runId).advance(count),
			drop: (runId) => script(runId).drop(),
			connections: (runId) => script(runId).connections,
			open: (runId) => script(runId).open,
		},
		settings: {
			get: async (plugin) => {
				const value = settings.get(plugin) ?? {};
				const parsed = plugins.get(plugin)?.persistentSettings?.safeParse(value);
				return {
					value: structuredClone(value),
					issues: parsed?.success === false ? issuesOf(parsed.error) : [],
				};
			},
			save: async (plugin, value) => {
				const schema = plugins.get(plugin)?.persistentSettings;
				if (!schema)
					return { ok: false, issues: [{ path: [], message: `${plugin} has no settings` }] };
				const parsed = schema.safeParse(value);
				if (!parsed.success) return { ok: false, issues: issuesOf(parsed.error) };
				settings.set(plugin, structuredClone(value));
				return { ok: true, value };
			},
			check: async (name) => {
				const plugin = plugins.get(name);
				if (!plugin) throw new ApiError(404, `The plugin ${name} was not found`);
				if (!plugin.test || plugin.auth) {
					return { ok: false, issues: [{ path: [], message: `${name} has no check` }] };
				}
				const parsed = plugin.persistentSettings?.safeParse(settings.get(name) ?? {}) ?? {
					success: true as const,
					data: {},
				};
				if (!parsed.success) return { ok: false, issues: issuesOf(parsed.error) };
				return { ok: true, value: plugin.test(parsed.data) };
			},
		},
		services: {
			list: async () => {
				const used = new Map<Service, ServiceStatus>();
				for (const plugin of seed.plugins) {
					if (!plugin.auth) continue;
					const { service, flow } = plugin.auth;
					const status = used.get(service) ?? {
						service,
						flow,
						status: grants.get(service) ?? { kind: "not-connected" },
						usedBy: [],
					};
					status.usedBy.push(plugin.name);
					used.set(service, status);
				}
				return structuredClone([...used.values()]);
			},
			requirements: async (service): Promise<AuthRequirement[]> => {
				const spec = authSpec(service);
				if (spec.flow === "token") {
					const fields = formSchema(spec.fields, { auth: true });
					return Object.keys(fields.properties ?? {}).length === 0
						? []
						: [{ kind: "fields", schema: fields }];
				}
				if (spec.flow === "none") return [];
				return unregistered.has(service)
					? [{ kind: "client", service }, { kind: "connect" }]
					: [{ kind: "connect" }];
			},
			redirectUri: async (service) => {
				const register = !loopbackOnly.has(service);
				const host = register ? "localhost" : "127.0.0.1";
				return {
					redirectUri: seed.redirectUris?.[service] ?? `http://${host}:5173/services/${service}`,
					register,
				};
			},
			clientForm: async (service) => formSchema(clientFormOf(service), { auth: true }),
			registerClient: async (service, input) => {
				const parsed = clientFormOf(service).safeParse(input);
				if (!parsed.success) return { ok: false, issues: issuesOf(parsed.error) };
				unregistered.delete(service);
				return { ok: true, value: null };
			},
			configure: async (service, input) => {
				const parsed = authSpec(service).fields.safeParse(input);
				if (!parsed.success) return { kind: "invalid", issues: issuesOf(parsed.error) };
				const failure = seed.testFailures?.[service];
				if (failure) return { kind: "test-failed", message: failure };
				grants.set(service, { kind: "connected" });
				return { kind: "saved" };
			},
			begin: async (service) => ({ authoriseUrl: `/services/${service}?code=fake-${service}` }),
			outcome: async (service, callback) => {
				if (callback.code !== `fake-${service}`) {
					return { kind: "failed", message: callback.error ?? "the service sent no code" };
				}
				grants.set(service, { kind: "connected" });
				return { kind: "connected" };
			},
		},
	};
}

/** Shaped like the server's: 32 random bytes, base64url (ADR-0018 §5). */
function webhookToken(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	return btoa(String.fromCharCode(...bytes))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replace(/=+$/, "");
}

function appletOf({ id, name, enabled, definition, schedule, hasWebhook }: Applet): Applet {
	return structuredClone({ id, name, enabled, definition, schedule, hasWebhook });
}

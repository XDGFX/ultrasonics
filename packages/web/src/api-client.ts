import type { RunEvent } from "@ultrasonics/core/run-events";
import type { JSONSchema, Service } from "@ultrasonics/plugin-sdk";
import type {
	Applet,
	AppletDefinition,
	AppletDraft,
	AppletListing,
	AuthChallenge,
	AuthRequirement,
	AuthSourceChange,
	AuthSourceSettings,
	CheckResult,
	ConfigureResult,
	ConnectOutcome,
	Exposure,
	InstanceInfo,
	NetworkAccess,
	NetworkAccessChange,
	PluginInfo,
	RedirectUri,
	RunNowResult,
	RunStatus,
	RunSummary,
	RunTrigger,
	Schedule,
	ServiceStatus,
	Slot,
	StoredSettings,
	UpdateCheckChange,
	UpdateCheckResult,
	UpdateCheckSetting,
	UpdateInstallResult,
	UpdateNotice,
	UpdateProgress,
	V1ImportReport,
	ValidationIssue,
	WebhookUrl,
} from "@ultrasonics/server/api";
import { type InjectionKey, inject } from "vue";

// The wire types are the server's: `z.infer` of `@ultrasonics/server/api`.
export type {
	Applet,
	AppletDefinition,
	AppletDraft,
	AppletListing,
	AuthSourceChange,
	AuthSourceSettings,
	CheckResult,
	ConfigureResult,
	ConnectOutcome,
	Exposure,
	InstanceInfo,
	NetworkAccess,
	NetworkAccessChange,
	PluginInfo,
	RedirectUri,
	RunNowResult,
	RunStatus,
	RunSummary,
	RunTrigger,
	Schedule,
	ServiceStatus,
	Slot,
	StoredSettings,
	UpdateCheckChange,
	UpdateCheckResult,
	UpdateCheckSetting,
	UpdateInstallResult,
	UpdateNotice,
	UpdateProgress,
	V1ImportReport,
};

/** A save's answer as the screens take it: the saved value, or the server's `422` issues. */
export type SaveResult<T> = { ok: true; value: T } | { ok: false; issues: ValidationIssue[] };

/** A response the UI didn't expect: the server's `{ message }`, or what was wrong with the reply. */
export class ApiError extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message);
		this.name = "ApiError";
	}
}

/** A run's event stream that stopped before the run's `end`, or sent something that isn't an event. */
export class RunStreamError extends Error {
	constructor(
		readonly reason: "closed" | "malformed",
		message: string,
	) {
		super(message);
		this.name = "RunStreamError";
	}
}

/** Every server call the screens make. Screens never call `fetch` or `EventSource` themselves. */
export interface ApiClient {
	instance(): Promise<InstanceInfo>;
	dismissExposure(): Promise<void>;
	/** Hides the update notice for `version`, the one it names; a later release shows again. */
	dismissUpdate(version: string): Promise<void>;
	/** Asks the desktop app to update to `version`, the one the notice names, and restart (ADR-0047). */
	installUpdate(version: string): Promise<UpdateInstallResult>;
	/** How far that install's download has got, or `null` when none is running. */
	updateProgress(): Promise<UpdateProgress>;
	v1Import: {
		/** The v1 import's report, dismissed or not; `null` when no import ran. */
		get(): Promise<V1ImportReport | null>;
		/** Hides the notice for good; the report stays readable. */
		dismiss(): Promise<void>;
	};
	/** The install's auth source: the settings in effect, and which ones configuration fixes. */
	authSource: {
		get(): Promise<AuthSourceSettings>;
		/** A field left out keeps its value; a fixed field may be sent with its configured value. */
		save(change: AuthSourceChange): Promise<SaveResult<AuthSourceSettings>>;
	};
	/** The update check (ADR-0046): its daily switch, `null` on an install that can't check. */
	updateCheck: {
		get(): Promise<UpdateCheckSetting | null>;
		save(change: UpdateCheckChange): Promise<SaveResult<UpdateCheckSetting>>;
		/** One check, now, whether or not the daily one is on. */
		now(): Promise<UpdateCheckResult>;
	};
	/** Who can open the install, from the next start; `null` when the build doesn't offer it. */
	networkAccess: {
		get(): Promise<NetworkAccess | null>;
		save(change: NetworkAccessChange): Promise<SaveResult<NetworkAccess>>;
	};
	plugins(): Promise<PluginInfo[]>;
	applets: {
		list(): Promise<AppletListing[]>;
		get(id: string): Promise<Applet>;
		create(draft: AppletDraft): Promise<SaveResult<Applet>>;
		update(id: string, draft: AppletDraft): Promise<SaveResult<Applet>>;
		/** Deletes the applet and its runs. */
		delete(id: string): Promise<void>;
		runNow(id: string): Promise<RunNowResult>;
	};
	triggers: {
		/** `null` clears the schedule. */
		setSchedule(appletId: string, schedule: Schedule | null): Promise<SaveResult<Applet>>;
		/** Replaces any existing token; the URL carries the token and is never returned again. */
		generateWebhook(appletId: string): Promise<WebhookUrl>;
		removeWebhook(appletId: string): Promise<void>;
	};
	runs: {
		get(id: string): Promise<RunSummary>;
		/** Replays from the first event, follows live, resumes after a drop, and ends after `end` or on abort. */
		events(id: string, signal?: AbortSignal): AsyncIterable<RunEvent>;
	};
	settings: {
		get(plugin: string): Promise<StoredSettings>;
		save(plugin: string, value: unknown): Promise<SaveResult<unknown>>;
		/** Runs a checkable plugin's `test()` on its stored settings; issues when they don't parse. */
		check(plugin: string): Promise<SaveResult<CheckResult>>;
	};
	services: {
		list(): Promise<ServiceStatus[]>;
		requirements(service: Service): Promise<AuthRequirement[]>;
		/**
		 * Where the service sends the user back, which the provider chooses from the wizard's origin,
		 * and whether the operator registers it with their app.
		 */
		redirectUri(service: Service): Promise<RedirectUri>;
		/** The provider's fixed form for a `client` requirement, and saving the operator's client. */
		clientForm(service: Service): Promise<JSONSchema>;
		registerClient(service: Service, input: unknown): Promise<SaveResult<null>>;
		configure(service: Service, input: unknown): Promise<ConfigureResult>;
		begin(service: Service): Promise<AuthChallenge>;
		/** Reads back the outcome of the OAuth return, from the query the wizard's route received. */
		outcome(service: Service, callback: Record<string, string>): Promise<ConnectOutcome>;
	};
}

export const apiKey: InjectionKey<ApiClient> = Symbol("ApiClient");

export function useApi(): ApiClient {
	const api = inject(apiKey);
	if (!api) throw new Error("No ApiClient provided at the app root");
	return api;
}

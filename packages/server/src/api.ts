// The `@ultrasonics/server/api` subpath, which the UI imports: Zod schemas for every request and
// response, and nothing that runs the server (enforced by a `noRestrictedImports` override in
// biome.json). Response schemas are written for the API, never re-exported db rows, so no column the
// UI doesn't name can leak.

import { FinishedRunStatus } from "@ultrasonics/core/run-events";
import type { JsonValue, RunTrigger as StoredRunTrigger } from "@ultrasonics/db";
import {
	AuthChallenge,
	AuthFailure,
	AuthRequirement,
	Component,
	Flow,
	type JSONSchema,
	Mode,
	Service,
	TestResult,
} from "@ultrasonics/plugin-sdk";
import { z } from "zod";

export { AuthChallenge, AuthRequirement };

/** A form JSON Schema from `toFormSchema`, as the plugin catalogue and the client form carry it. */
export const JsonSchema = z.custom<JSONSchema>(
	(value) => typeof value === "object" && value !== null && !Array.isArray(value),
);

export const ValidationIssue = z.object({
	path: z.array(z.union([z.string(), z.number()])),
	message: z.string(),
});
export type ValidationIssue = z.infer<typeof ValidationIssue>;

/** Every `4xx` and `5xx` body except a `422`. */
export const ErrorBody = z.object({ message: z.string() });
export type ErrorBody = z.infer<typeof ErrorBody>;

/** A `422` body: what failed validation, by path. */
export const IssuesBody = z.object({ issues: z.array(ValidationIssue) });
export type IssuesBody = z.infer<typeof IssuesBody>;

/** The first request a `bootstrapped` install served to a public address (ADR-0015 §6). */
export const Exposure = z.object({
	/** Epoch milliseconds. */
	at: z.number(),
	address: z.string(),
});
export type Exposure = z.infer<typeof Exposure>;

const SEMVER =
	/^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-(0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(\.(0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*)?(\+[0-9a-zA-Z-]+(\.[0-9a-zA-Z-]+)*)?$/;

/**
 * A SemVer 2.0.0 version, with one leading `v` allowed and dropped: `v2.0.0-beta.3` and
 * `2.0.0-beta.3` are the same version.
 */
export const ReleaseVersion = z
	.string()
	.regex(SEMVER, "Not a version, such as 2.0.1 or 2.0.0-beta.3")
	.transform((text) => text.replace(/^v/, ""));
export type ReleaseVersion = z.infer<typeof ReleaseVersion>;

/** A release newer than the one this install runs, which the UI shows as its update notice. */
export const UpdateNotice = z.object({
	version: z.string(),
	/** The release's notes on GitHub, built by the server from the release's tag. */
	url: z.string(),
	/** Epoch milliseconds, or `null` when GitHub gave no time. */
	publishedAt: z.number().nullable(),
});
export type UpdateNotice = z.infer<typeof UpdateNotice>;

/** The body of `POST /api/instance/update/dismiss`: the version the notice named. */
export const UpdateDismissal = z.object({ version: ReleaseVersion });
export type UpdateDismissal = z.infer<typeof UpdateDismissal>;

export const InstanceInfo = z.object({
	/** Shown to everyone until dismissed with `DELETE /api/instance/exposure`. */
	exposure: Exposure.nullable(),
	/** The release this server was built as, or `0.0.0-dev` for a build nobody stamped. */
	version: z.string(),
	/**
	 * Whether this install asks GitHub daily for newer releases. False when settings or
	 * `UPDATE_CHECK=off` turn it off, on a build with no release version, and when hosted.
	 */
	updateCheck: z.boolean(),
	/** Null unless a check, daily or asked for, found a newer release that has not been dismissed. */
	update: UpdateNotice.nullable(),
	/** How this install takes an update (ADR-0047): itself, by pulling its image, or by hand. */
	updates: z.enum(["in-app", "docker"]).nullable(),
});
export type InstanceInfo = z.infer<typeof InstanceInfo>;

/**
 * `GET /api/instance/update-check`, or `null` on an install that can't check (ADR-0046): whether
 * it checks daily, and whether `UPDATE_CHECK` sets that, so the API refuses to change it.
 */
export const UpdateCheckSetting = z.object({ on: z.boolean(), fixed: z.boolean() });
export type UpdateCheckSetting = z.infer<typeof UpdateCheckSetting>;

/** What a refused change to the switch says; the settings screen shows it. */
export const UPDATE_CHECK_FIXED = "Set by UPDATE_CHECK in your configuration. Change it there.";

/** The body of `PUT /api/instance/update-check`. */
export const UpdateCheckChange = z.strictObject({ on: z.boolean() });
export type UpdateCheckChange = z.infer<typeof UpdateCheckChange>;

/**
 * The answer to `POST /api/instance/update/check`: the newer release on offer, dismissed or not,
 * `null` when the install is up to date, or why the check learnt nothing.
 */
export const UpdateCheckResult = z.discriminatedUnion("ok", [
	z.object({ ok: z.literal(true), update: UpdateNotice.nullable() }),
	z.object({ ok: z.literal(false), message: z.string() }),
]);
export type UpdateCheckResult = z.infer<typeof UpdateCheckResult>;

/** The body of `POST /api/instance/update/install`: the version the notice named. */
export const UpdateInstallRequest = z.object({ version: ReleaseVersion });
export type UpdateInstallRequest = z.infer<typeof UpdateInstallRequest>;

/**
 * `GET /api/instance/update/progress`: how far the release's download has got, while an install
 * runs, or `null` when none does. `total` is `null` when the server didn't say how big it is.
 */
export const UpdateProgress = z
	.object({ received: z.int().nonnegative(), total: z.int().positive().nullable() })
	.nullable();
export type UpdateProgress = z.infer<typeof UpdateProgress>;

/** Its answer: the app is restarting into the release, or why it couldn't, with nothing changed. */
export const UpdateInstallResult = z.discriminatedUnion("ok", [
	z.object({ ok: z.literal(true) }),
	z.object({ ok: z.literal(false), message: z.string() }),
]);
export type UpdateInstallResult = z.infer<typeof UpdateInstallResult>;

/**
 * `GET /api/instance/v1-import`: the v1 import's report, or `null` when none ran. The UI shows its
 * notice until it is dismissed with `POST /api/instance/v1-import/dismiss` (ADR-0017 §6).
 */
export const V1ImportReport = z.object({
	/** Epoch milliseconds. */
	importedAt: z.number(),
	imported: z.int().nonnegative(),
	skipped: z.int().nonnegative(),
	/** The same Markdown as `<DATA_DIR>/v1-import-report.md`. */
	markdown: z.string(),
	dismissed: z.boolean(),
});
export type V1ImportReport = z.infer<typeof V1ImportReport>;

/** The auth sources an install can run on. `oauth` waits for the hosted tier, so no API takes it. */
export const SelfHostAuthSource = z.enum(["bootstrapped", "proxy"]);
export type SelfHostAuthSource = z.infer<typeof SelfHostAuthSource>;

export const PROXY_USER_HEADER_MESSAGE =
	"A header name is letters, digits and hyphens, such as Remote-User";

/** The header a trusted proxy names its logged-in user in: an RFC 9110 token, trimmed. */
export const ProxyUserHeader = z
	.string()
	.trim()
	.regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,100}$/, PROXY_USER_HEADER_MESSAGE);

/** Which of the auth source's settings configuration fixes, so the API refuses to change them. */
export const AuthSourceFixed = z.object({
	source: z.boolean(),
	trustedProxies: z.boolean(),
	proxyUserHeader: z.boolean(),
});
export type AuthSourceFixed = z.infer<typeof AuthSourceFixed>;

/** `GET /api/instance/auth-source`: the settings in effect, and which ones configuration fixes. */
export const AuthSourceSettings = z.object({
	source: SelfHostAuthSource,
	/** Addresses and CIDRs, as typed. */
	trustedProxies: z.array(z.string()),
	proxyUserHeader: z.string(),
	fixed: AuthSourceFixed,
});
export type AuthSourceSettings = z.infer<typeof AuthSourceSettings>;

/**
 * The body of `PUT /api/instance/auth-source`. A field left out keeps its value; a fixed field may
 * be sent only with its configured value, so a form can send every field.
 */
export const AuthSourceChange = z.strictObject({
	source: SelfHostAuthSource.optional(),
	trustedProxies: z.array(z.string()).optional(),
	proxyUserHeader: ProxyUserHeader.optional(),
});
export type AuthSourceChange = z.infer<typeof AuthSourceChange>;

/**
 * `GET /api/instance/network-access`, or `null` when the build doesn't offer it (ADR-0045 §6).
 * `open` is the choice in effect from the next start, `listeningOpen` what this process listens on.
 */
export const NetworkAccess = z.object({
	open: z.boolean(),
	listeningOpen: z.boolean(),
	/** `HOST` sets it, so the API refuses to change it. */
	fixed: z.boolean(),
});
export type NetworkAccess = z.infer<typeof NetworkAccess>;

/** The body of `PUT /api/instance/network-access`. */
export const NetworkAccessChange = z.strictObject({ open: z.boolean() });
export type NetworkAccessChange = z.infer<typeof NetworkAccessChange>;

export const PluginInfo = z.object({
	name: z.string(),
	description: z.string(),
	version: z.string(),
	components: z.array(Component),
	mode: z.array(Mode),
	service: Service.optional(),
	/** Form JSON Schema; absent when the plugin has no persistent settings. */
	persistentSettings: JsonSchema.optional(),
	instanceSettings: z.partialRecord(Component, JsonSchema),
	/** It defines `test()` and declares no `auth`, whose check is the service wizard's instead. */
	checkable: z.boolean(),
});
export type PluginInfo = z.infer<typeof PluginInfo>;

// `settings` is checked against the plugin's own schema by the server, which reports issues by path.
export const Slot = z.object({ plugin: z.string(), settings: z.unknown() });
export type Slot = z.infer<typeof Slot>;

export const AppletDefinition = z.object({
	inputs: z.array(Slot),
	modifiers: z.array(Slot),
	outputs: z.array(Slot),
});
export type AppletDefinition = z.infer<typeof AppletDefinition>;

/** The body of `POST /api/applets` and `PUT /api/applets/:id`. */
export const AppletDraft = z.object({
	name: z.string(),
	enabled: z.boolean(),
	definition: AppletDefinition,
});
export type AppletDraft = z.infer<typeof AppletDraft>;

/** ADR-0018 §1, as the UI shows it; the db's `Schedule` validates what is written. */
export const Schedule = z.object({
	kind: z.literal("interval"),
	unit: z.enum(["hour", "day", "week"]),
	count: z.int(),
	anchor: z.string(),
	timeZone: z.string(),
});
export type Schedule = z.infer<typeof Schedule>;

/** The most of each unit a schedule may step: a year, beyond which nobody syncs (ADR-0018 §1). */
export const MAX_SCHEDULE_COUNT = { hour: 8_760, day: 365, week: 52 } as const;

/** A refinement adding an issue at `count` when a schedule steps further than `MAX_SCHEDULE_COUNT`. */
export function checkScheduleCount(
	{ unit, count }: Pick<Schedule, "unit" | "count">,
	ctx: z.RefinementCtx,
): void {
	const most = MAX_SCHEDULE_COUNT[unit];
	if (count <= most) return;
	ctx.addIssue({
		code: "custom",
		path: ["count"],
		input: count,
		message: `At most ${most} ${unit}s: a schedule repeats at least once a year`,
	});
}

export const Applet = AppletDraft.extend({
	id: z.string(),
	schedule: Schedule.nullable(),
	hasWebhook: z.boolean(),
});
export type Applet = z.infer<typeof Applet>;

export const RunStatus = z.enum(["running", ...FinishedRunStatus.options]);
export type RunStatus = z.infer<typeof RunStatus>;

export const RunTrigger = z.enum([
	"schedule",
	"webhook",
	"manual",
] as const satisfies readonly StoredRunTrigger[]);
export type RunTrigger = z.infer<typeof RunTrigger>;

export const AppletListing = Applet.extend({
	state: z.enum(["idle", "running", "queued"]),
	lastRun: z.object({ id: z.string(), status: RunStatus, at: z.number() }).nullable(),
	/**
	 * Epoch milliseconds: the next slot, or an enabled applet's pending retry when that is sooner.
	 * Null when the applet has neither.
	 */
	nextRunAt: z.number().nullable(),
});
export type AppletListing = z.infer<typeof AppletListing>;

/** Run now's answer: the run it started, or `queued` behind the applet's current run (ADR-0026 §5). */
export const RunNowResult = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("started"), runId: z.string() }),
	z.object({ kind: z.literal("queued") }),
]);
export type RunNowResult = z.infer<typeof RunNowResult>;

/** A freshly generated webhook, the only time its token is shown (ADR-0018 §5). */
export const WebhookUrl = z.object({ url: z.string() });
export type WebhookUrl = z.infer<typeof WebhookUrl>;

/** The inbound webhook's `202`: a run started, or one more queued behind the current run. */
export const WebhookFired = z.object({ status: z.enum(["started", "queued"]) });
export type WebhookFired = z.infer<typeof WebhookFired>;

export const RunSummary = z.object({
	id: z.string(),
	appletId: z.string(),
	trigger: RunTrigger,
	status: RunStatus,
	startedAt: z.number(),
	finishedAt: z.number().nullable(),
});
export type RunSummary = z.infer<typeof RunSummary>;

export const StoredSettings = z.object({
	/** The stored value, raw, even when it no longer parses (ADR-0019 §7). */
	value: z.unknown(),
	/** What the stored value fails today. */
	issues: z.array(ValidationIssue),
});
export type StoredSettings = z.infer<typeof StoredSettings>;

/** The answer of `POST /api/settings/:plugin/check`: the plugin's own `TestResult`, as plain data. */
export const CheckResult = TestResult;
export type CheckResult = z.infer<typeof CheckResult>;

export const ServiceStatus = z.object({
	service: Service,
	flow: Flow,
	status: z.discriminatedUnion("kind", [
		z.object({ kind: z.literal("connected") }),
		z.object({ kind: z.literal("not-connected") }),
		z.object({ kind: z.literal("failed"), failure: AuthFailure }),
	]),
	/** Names of the plugins that declare this service. */
	usedBy: z.array(z.string()),
});
export type ServiceStatus = z.infer<typeof ServiceStatus>;

export const ServiceParams = z.object({ service: Service });

/**
 * `GET /api/services/:service/redirect-uri`. `register` is false for a service that redirects to any
 * loopback address without it being registered with the operator's app.
 */
export const RedirectUri = z.object({ redirectUri: z.string(), register: z.boolean() });
export type RedirectUri = z.infer<typeof RedirectUri>;

/** `POST /api/services/:service/configure`: `200` when saved or the test failed, `422` invalid. */
export const ConfigureResult = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("saved") }),
	z.object({ kind: z.literal("invalid"), issues: z.array(ValidationIssue) }),
	z.object({ kind: z.literal("test-failed"), message: z.string() }),
]);
export type ConfigureResult = z.infer<typeof ConfigureResult>;

/** The body of `POST /api/services/:service/complete`: the query the OAuth return carried. */
export const OAuthCallback = z.record(z.string(), z.string());

export const ConnectOutcome = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("connected") }),
	z.object({ kind: z.literal("failed"), message: z.string() }),
]);
export type ConnectOutcome = z.infer<typeof ConnectOutcome>;

/** A body the route then checks against a plugin's or provider's own schema, with issues by path. */
export const JsonBody: z.ZodType<JsonValue> = z.json();

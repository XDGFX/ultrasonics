import {
	JsonObject,
	type OpenDatabase,
	V1_IMPORT_MARKER_KEY,
	V1ImportMarker,
} from "@ultrasonics/db";
import { authStore } from "@ultrasonics/db/auth-store";
import { type Service, withMeta } from "@ultrasonics/plugin-sdk";
import { z } from "zod";
import { Exposure, ReleaseVersion, UpdateDismissal } from "./api.ts";
import { replacesDismissal } from "./update-check.ts";

/**
 * The form for the operator's own app on an OAuth service (ADR-0013 §7): a Zod object whose value
 * has a string `clientId`, with the service's own format rule and copy. A service may add fields;
 * a `clientSecret` makes the client stored sealed (ADR-0040).
 */
export type ClientForm = z.ZodObject & z.ZodType<{ clientId: string; clientSecret?: string }>;

/** What the operator registered: a client ID, and whatever else the service's form asks for. */
export type OperatorClient = z.output<ClientForm>;

const hasSecret = (form: ClientForm) => "clientSecret" in form.shape;

const spotifyClientForm = z.object({
	clientId: withMeta(
		z
			.string()
			.trim()
			.regex(/^[0-9a-fA-F]{32}$/, "A client ID is 32 characters, each 0–9 or a–f"),
		{
			title: "client id",
			description:
				"From your app's page at developer.spotify.com/dashboard. Development mode allows five users, each added under User Management, and the app's owner needs Spotify Premium.",
			placeholder: "32 characters, 0–9 and a–f",
		},
	),
});

// The scopes listed here are the Tidal plugin's; a server test fails when the two drift apart.
const tidalClientForm = withMeta(
	z.object({
		clientId: withMeta(
			z
				.string()
				.trim()
				.min(1, { error: "Paste your app's client ID", abort: true })
				.max(128, { error: "A client ID is at most 128 characters", abort: true })
				.regex(/^\S+$/, "A client ID has no spaces in it"),
			{ title: "client id" },
		),
	}),
	{
		description:
			"Register an app at developer.tidal.com/dashboard. Add the redirect URI above to it and tick these scopes: playlists.read, playlists.write, collection.read, search.read, user.read. Then paste its client ID here. ultrasonics never asks for the client secret.",
		// The terms notice (spec #265, decision 2). If Tidal approves in writing, edit it here alone.
		warning:
			"Tidal's Developer Guidelines prohibit \"enabling the transfer of data to another service\" without Tidal's written approval, and its Developer Terms allow non-commercial use only. Syncing playlists between Tidal and another service is that transfer. The app you register is yours, and you accept Tidal's terms for it yourself. Read the guidelines first: developer.tidal.com/documentation/guidelines/guidelines-developer-guidelines",
	},
);

// A Desktop app client, whose secret Google issues and the token requests carry (spec #259).
const youtubeClientForm = z.object({
	clientId: withMeta(
		z
			.string({ error: "Paste your client's ID" })
			.trim()
			.regex(
				/^\S+\.apps\.googleusercontent\.com$/,
				"A Google client ID ends .apps.googleusercontent.com",
			),
		{
			title: "client id",
			description:
				"In Google Cloud, create a project with its audience set to Personal, enable YouTube Data API v3, then create an OAuth client of type Desktop app. Personal works only for the Google account that owns the project, and its connection doesn't expire. External in Testing works too, but Google ends the connection every seven days. By connecting you agree to YouTube's Terms of Service (youtube.com/t/terms). Google's privacy policy is at policies.google.com/privacy.",
			placeholder: "….apps.googleusercontent.com",
		},
	),
	clientSecret: withMeta(
		z.string({ error: "Paste your client's secret" }).trim().min(1, "Paste your client's secret"),
		{
			title: "client secret",
			description:
				"Google shows this once, when you create the client. If you've lost it, add a new secret on the client's page.",
			secret: true,
		},
	),
});

/**
 * The one table of client forms, a row for every service with OAuth endpoints (spec #265,
 * decision 3). The stored client is the row's parsed value, under `oauth-client:<service>`.
 */
export const clientForms: Partial<Record<Service, ClientForm>> = {
	spotify: spotifyClientForm,
	tidal: tidalClientForm,
	youtube: youtubeClientForm,
};

/** The service's client form; a service with endpoints and no row is a build bug. */
export function clientFormFor(service: Service): ClientForm {
	const form = clientForms[service];
	if (!form) throw new Error(`No client form is defined for ${service}`);
	return form;
}

/** What the update check last learnt, and when it last asked (spec #287, decision 26). */
export const UpdateCheckRecord = z.object({
	/** The version that made the record. A record made by another version is ignored. */
	runningVersion: z.string(),
	/** Epoch milliseconds. */
	attemptedAt: z.number(),
	/** The release the last answer offered this install, or `null` for none. */
	latest: z
		.object({
			version: ReleaseVersion,
			/** GitHub's tag, a version too, so the release notes link built from it is safe. */
			tag: z.string().refine((tag) => ReleaseVersion.safeParse(tag).success),
			/** Epoch milliseconds. */
			publishedAt: z.number().nullable(),
		})
		.nullable(),
	/** Epoch milliseconds: a newer release was still settling, and may be offered from then. */
	recheckAt: z.number().optional(),
});
export type UpdateCheckRecord = z.infer<typeof UpdateCheckRecord>;

const clientKey = (service: Service) => `oauth-client:${service}`;
const EXPOSURE_KEY = "exposure";
const UPDATE_CHECK_KEY = "update-check";
const UPDATE_DISMISSED_KEY = "update-dismissed";
const DAILY_CHECK_KEY = "update-check-daily";
const DailyCheck = z.object({ on: z.boolean() });

/** One dismissal at a time, so an older one read alongside a newer one can't overwrite it. */
let dismissals: Promise<void> = Promise.resolve();

/**
 * The operator's client credentials, the install's exposure record, the v1 import's marker and the
 * update check's two records in `instance_settings`, and nothing else. Writable by the install's
 * account because Phase 1 refuses
 * `AUTH_SOURCE=oauth`, so that account is the operator (spec #134, decision 5).
 */
export function operatorSettings(db: OpenDatabase) {
	const store = authStore(db);
	const v1Import = async () =>
		V1ImportMarker.safeParse(await store.instanceSettings.get(V1_IMPORT_MARKER_KEY)).data;
	const dismissedUpdate = async (): Promise<string | undefined> =>
		UpdateDismissal.safeParse(await store.instanceSettings.get(UPDATE_DISMISSED_KEY)).data?.version;
	return {
		/** Throws `CredentialKeyMismatchError` for a sealed client when `ENCRYPTION_KEY` has changed. */
		async client(service: Service): Promise<OperatorClient | undefined> {
			const form = clientForms[service];
			if (!form) return undefined;
			const { instanceSettings } = store;
			const stored = hasSecret(form)
				? await instanceSettings.getSealed(clientKey(service))
				: await instanceSettings.get(clientKey(service));
			return form.safeParse(stored).data;
		},
		async registerClient(service: Service, client: OperatorClient): Promise<void> {
			const form = clientFormFor(service);
			const parsed = JsonObject.parse(form.parse(client));
			if (hasSecret(form)) await store.instanceSettings.putSealed(clientKey(service), parsed);
			else await store.instanceSettings.put(clientKey(service), parsed);
		},
		async exposure(): Promise<Exposure | undefined> {
			return Exposure.safeParse(await store.instanceSettings.get(EXPOSURE_KEY)).data;
		},
		/** Keeps the first public request until it is dismissed, so later ones never replace it. */
		async recordExposure(exposure: Exposure): Promise<void> {
			await store.instanceSettings.putIfAbsent(EXPOSURE_KEY, Exposure.parse(exposure));
		},
		async dismissExposure(): Promise<void> {
			await store.instanceSettings.remove(EXPOSURE_KEY);
		},
		/** The v1 importer's marker, or `undefined` when no import ran. */
		v1Import,
		/** Sets `dismissed` and keeps the marker; returns false when no import ran. */
		async dismissV1Import(): Promise<boolean> {
			const marker = await v1Import();
			if (!marker) return false;
			await store.instanceSettings.put(V1_IMPORT_MARKER_KEY, { ...marker, dismissed: true });
			return true;
		},
		/** The update check's record, written only by the checker; one that does not parse is absent. */
		async updateCheckRecord(): Promise<UpdateCheckRecord | undefined> {
			return UpdateCheckRecord.safeParse(await store.instanceSettings.get(UPDATE_CHECK_KEY)).data;
		},
		async recordUpdateCheck(record: UpdateCheckRecord): Promise<void> {
			await store.instanceSettings.put(UPDATE_CHECK_KEY, UpdateCheckRecord.parse(record));
		},
		/** The settings screen's switch for the daily check, or `undefined` until it is used. */
		async dailyUpdateCheck(): Promise<boolean | undefined> {
			return DailyCheck.safeParse(await store.instanceSettings.get(DAILY_CHECK_KEY)).data?.on;
		},
		async setDailyUpdateCheck(on: boolean): Promise<void> {
			await store.instanceSettings.put(DAILY_CHECK_KEY, { on });
		},
		/** The version whose update notice was dismissed; written only by the dismiss route. */
		dismissedUpdate,
		/** Stores `version` as dismissed, unless the same or a newer version already is. */
		dismissUpdate(version: string): Promise<void> {
			const dismissal = dismissals.then(async () => {
				if (!replacesDismissal(version, await dismissedUpdate())) return;
				await store.instanceSettings.put(UPDATE_DISMISSED_KEY, UpdateDismissal.parse({ version }));
			});
			dismissals = dismissal.catch(() => undefined);
			return dismissal;
		},
	};
}

export type OperatorSettings = ReturnType<typeof operatorSettings>;

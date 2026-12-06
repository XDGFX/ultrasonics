import type { AccountStore } from "@ultrasonics/db";
import type { AuthChallenge, AuthFailure, AuthSpec, Service } from "@ultrasonics/plugin-sdk";
import { z } from "zod";
import type { RedirectUri } from "../api.ts";
import type { OperatorClient } from "../operator-settings.ts";

/** Where a service authorises and issues tokens: server-side data, never a plugin's (spec #136). */
export interface OAuthEndpoint {
	authoriseUrl: string;
	tokenUrl: string;
	/** `loopback`: the service redirects only to a loopback address it needs no registration for. */
	redirect?: "loopback";
}
export type OAuthEndpoints = Partial<Record<Service, OAuthEndpoint>>;

export const serviceEndpoints: OAuthEndpoints = {
	spotify: {
		authoriseUrl: "https://accounts.spotify.com/authorize",
		tokenUrl: "https://accounts.spotify.com/api/token",
	},
	tidal: {
		authoriseUrl: "https://login.tidal.com/authorize",
		tokenUrl: "https://auth.tidal.com/v1/oauth2/token",
	},
	// A Desktop app client: loopback redirects on any port and path, registered nowhere (ADR-0040).
	youtube: {
		authoriseUrl: "https://accounts.google.com/o/oauth2/v2/auth",
		tokenUrl: "https://oauth2.googleapis.com/token",
		redirect: "loopback",
	},
};

/** How long a started connect may wait for its return. */
export const PENDING_CONNECT_MS = 10 * 60_000;
/** A token this close to expiry is refreshed before it is handed out. */
export const REFRESH_MARGIN_MS = 60_000;
const timeoutMs = 30_000;

/**
 * The `oauth2-pkce` grant document, encrypted in `credentials.secret` (spec #136, decision 6).
 * `clientId` binds it to the app that issued it; `failed` is set only by `invalid_grant`.
 */
export const PkceGrant = z.object({
	accessToken: z.string(),
	refreshToken: z.string(),
	scope: z.string(),
	clientId: z.string(),
	failed: z.object({ at: z.number(), message: z.string() }).optional(),
});
export type PkceGrant = z.infer<typeof PkceGrant>;

/** A connect that could not finish, with a message the wizard shows. */
export class ConnectRefusedError extends Error {
	override readonly name = "ConnectRefusedError";
}

interface PendingConnect {
	service: Service;
	verifier: string;
	redirectUri: string;
	clientId: string;
	/** The operator's client secret, for a service whose client form has one; only ever in memory. */
	clientSecret?: string;
	startedAt: number;
}

const TokenResponse = z.object({
	access_token: z.string().min(1),
	expires_in: z.number().positive(),
	refresh_token: z.string().min(1).optional(),
	scope: z.string().optional(),
});
const TokenError = z.object({ error: z.string() });

type TokenAnswer =
	| { ok: true; tokens: z.output<typeof TokenResponse> }
	| { ok: false; status: number; error: string | undefined };

const base64url = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const randomToken = (bytes: number) => base64url(crypto.getRandomValues(new Uint8Array(bytes)));

const isLoopback = (hostname: string) => hostname === "127.0.0.1" || hostname === "[::1]";

/**
 * The redirect URI for a wizard at `origin` (spec #136, decision 1): the origin itself when the
 * service will accept it, otherwise the loopback address on the same port, finished by pasting. A
 * `loopback` service accepts no HTTPS origin, and needs no URI registered (spec #259, decision 3).
 */
function redirectFor(
	service: Service,
	origin: string,
	rule: OAuthEndpoint["redirect"],
): { redirectUri: string; register: boolean } {
	const url = new URL(origin);
	const register = rule !== "loopback";
	if ((register && url.protocol === "https:") || isLoopback(url.hostname)) {
		return { redirectUri: `${url.origin}/services/${service}`, register };
	}
	const port = url.port ? `:${url.port}` : "";
	return { redirectUri: `http://127.0.0.1${port}/services/${service}`, register };
}

/** Only the `oauth2` flow sends a client secret; `oauth2-pkce` never does (ADR-0005). */
const secretFor = (spec: AuthSpec, client: OperatorClient | undefined) =>
	spec.flow === "oauth2" ? client?.clientSecret : undefined;

/** What `complete` reports when the token endpoint refuses a client that has a secret. */
export const UNRECOGNISED_CLIENT_MESSAGE =
	'That client ID and secret weren\'t recognised. Choose "use a different app" and enter them again';

export const authFailure = (
	service: Service,
	code: AuthFailure["code"],
	message: string,
): AuthFailure => ({ service, code, message });

/** Every `oauth2*` service needs the operator's own app first (ADR-0013 §7). */
export const noClientFailure = (service: Service) =>
	authFailure(service, "misconfigured", `Register your own ${service} app before connecting`);

/**
 * A stored grant document, checked from stored state alone: the grant, or why it needs a
 * reconnect. Shared by `resolve()` and the services list, so both say the same.
 */
export function checkGrant(
	spec: AuthSpec,
	document: unknown,
	clientId: string,
): { ok: true; grant: PkceGrant } | { ok: false; reason: string } {
	const parsed = PkceGrant.safeParse(document);
	if (!parsed.success) {
		return { ok: false, reason: `The stored ${spec.service} grant is unreadable; connect again` };
	}
	const reason = reconnectReason(spec, parsed.data, clientId);
	return reason === undefined ? { ok: true, grant: parsed.data } : { ok: false, reason };
}

/**
 * What a scope lets ultrasonics do, so a grant made without it can say why it must be made again
 * (spec #183). Server-side data, like the endpoints.
 */
const scopePermissions: Partial<Record<Service, Record<string, string>>> = {
	spotify: {
		"playlist-modify-private": "change your playlists",
		"playlist-modify-public": "change your playlists",
	},
	youtube: {
		"https://www.googleapis.com/auth/youtube": "change your playlists",
	},
};

function reconnectReason(spec: AuthSpec, grant: PkceGrant, clientId: string): string | undefined {
	if (grant.failed) return grant.failed.message;
	if (grant.clientId !== clientId) {
		return `Your ${spec.service} app changed since you connected; connect again`;
	}
	const granted = new Set(grant.scope.split(" "));
	const missing = ("scopes" in spec ? spec.scopes : []).filter((scope) => !granted.has(scope));
	if (missing.length === 0) return undefined;
	const permissions = new Set(
		missing.flatMap((scope) => scopePermissions[spec.service]?.[scope] ?? []),
	);
	return permissions.size > 0
		? `ultrasonics now needs permission to ${[...permissions].join(" and ")} on ${spec.service}; connect again`
		: `ultrasonics now needs more access to ${spec.service} than you granted; connect again`;
}

export interface PkceFlowOptions {
	/** The token and authorise URLs per service; tests point them at a fake. */
	endpoints?: OAuthEndpoints;
	now?: () => number;
}

/**
 * The `oauth2-pkce` flow, and the `oauth2` flow, which is the same with the operator's client secret
 * in its token requests (ADR-0040). One per server, since a provider is built per request but a
 * connect spans two requests and a refresh must be shared by every run. Nothing here logs, and no
 * error it throws carries a token, code, verifier or client secret.
 */
export class PkceFlow {
	readonly #endpoints: OAuthEndpoints;
	readonly #now: () => number;
	/** Started connects, keyed by account and `state`, so one account can't finish another's. */
	readonly #pending = new Map<string, PendingConnect>();
	/** Refreshes in flight, keyed by account and service. */
	readonly #refreshing = new Map<string, Promise<string>>();

	constructor(options: PkceFlowOptions = {}) {
		this.#endpoints = options.endpoints ?? serviceEndpoints;
		this.#now = options.now ?? Date.now;
	}

	/** Whether the server knows where `service` authorises; without it, nothing can connect. */
	supports(service: Service): boolean {
		return this.#endpoints[service] !== undefined;
	}

	/** Where the service sends a wizard at `origin` back to, and whether the operator registers it. */
	redirect(service: Service, origin: string): RedirectUri {
		return redirectFor(service, origin, this.#endpoints[service]?.redirect);
	}

	async begin(
		accountId: string,
		spec: AuthSpec,
		client: OperatorClient,
		redirectUri: string,
	): Promise<AuthChallenge> {
		const endpoint = this.#endpoint(spec.service);
		this.#forgetExpired();
		const verifier = randomToken(48);
		const state = randomToken(32);
		const { clientId } = client;
		const clientSecret = secretFor(spec, client);
		this.#pending.set(accountKey(accountId, state), {
			service: spec.service,
			verifier,
			redirectUri,
			clientId,
			...(clientSecret === undefined ? {} : { clientSecret }),
			startedAt: this.#now(),
		});
		const challenge = base64url(
			new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))),
		);
		const url = new URL(endpoint.authoriseUrl);
		url.search = new URLSearchParams({
			client_id: clientId,
			response_type: "code",
			redirect_uri: redirectUri,
			code_challenge_method: "S256",
			code_challenge: challenge,
			state,
			scope: ("scopes" in spec ? spec.scopes : []).join(" "),
		}).toString();
		return { authoriseUrl: url.href };
	}

	/** Exchanges the code a return carried, replacing any earlier grant and its `failed` mark. */
	async complete(
		accountId: string,
		spec: AuthSpec,
		store: AccountStore,
		callback: unknown,
	): Promise<void> {
		const query = z.record(z.string(), z.string()).safeParse(callback);
		const params = query.success ? query.data : {};
		const state = params.state;
		const pending = state === undefined ? undefined : this.#take(accountId, state);
		const error = params.error;
		if (error !== undefined) {
			throw new ConnectRefusedError(
				error === "access_denied"
					? `You cancelled on ${spec.service}'s consent page, so ${spec.service} is not connected`
					: `${spec.service} refused to connect (${safeCode(error)})`,
			);
		}
		if (!pending || pending.service !== spec.service) {
			throw new ConnectRefusedError(
				`That connect was not started here, was already used, or is more than ${PENDING_CONNECT_MS / 60_000} minutes old; start again`,
			);
		}
		const code = params.code;
		if (!code) {
			throw new ConnectRefusedError(`${spec.service} sent no code back; start again`);
		}
		const answer = await this.#token(
			spec.service,
			{
				grant_type: "authorization_code",
				code,
				redirect_uri: pending.redirectUri,
				client_id: pending.clientId,
				code_verifier: pending.verifier,
			},
			pending.clientSecret,
		).catch(() => {
			throw new ConnectRefusedError(
				`Could not reach ${spec.service} to finish connecting; start again`,
			);
		});
		if (!answer.ok && answer.error === "invalid_client" && pending.clientSecret !== undefined) {
			throw new ConnectRefusedError(UNRECOGNISED_CLIENT_MESSAGE);
		}
		if (!answer.ok || !answer.tokens.refresh_token) {
			throw new ConnectRefusedError(
				answer.ok
					? `${spec.service} issued no refresh token; start again`
					: `${spec.service} refused the connection (${refusalOf(answer)}); start again`,
			);
		}
		const { tokens } = answer;
		const grant: PkceGrant = {
			accessToken: tokens.access_token,
			refreshToken: tokens.refresh_token ?? "",
			scope: tokens.scope ?? ("scopes" in spec ? spec.scopes.join(" ") : ""),
			clientId: pending.clientId,
		};
		await store.credentials.put(spec.service, grant, this.#now() + tokens.expires_in * 1000);
	}

	/** The access token, refreshed lazily and single-flight; rejects with an `AuthFailure`. */
	async resolve(
		accountId: string,
		spec: AuthSpec,
		store: AccountStore,
		client: OperatorClient | undefined,
	): Promise<{ accessToken: string }> {
		const usable = await this.#usableGrant(spec, store, client);
		if (this.#fresh(usable.stored.expiresAt)) return { accessToken: usable.grant.accessToken };
		const key = accountKey(accountId, spec.service);
		let flight = this.#refreshing.get(key);
		if (!flight) {
			flight = this.#refresh(spec, store, client).finally(() => this.#refreshing.delete(key));
			this.#refreshing.set(key, flight);
		}
		return { accessToken: await flight };
	}

	async #usableGrant(spec: AuthSpec, store: AccountStore, client: OperatorClient | undefined) {
		const stored = await store.credentials.get(spec.service);
		if (!stored) {
			throw authFailure(spec.service, "not-connected", `${spec.service} is not connected`);
		}
		if (client === undefined) throw noClientFailure(spec.service);
		const checked = checkGrant(spec, stored.document, client.clientId);
		if (!checked.ok) throw authFailure(spec.service, "reconnect", checked.reason);
		return { grant: checked.grant, stored };
	}

	#fresh(expiresAt: number | null): boolean {
		return expiresAt !== null && expiresAt - this.#now() > REFRESH_MARGIN_MS;
	}

	async #refresh(
		spec: AuthSpec,
		store: AccountStore,
		client: OperatorClient | undefined,
	): Promise<string> {
		// Read again inside the flight: a flight that just finished may have refreshed it already.
		const { grant, stored } = await this.#usableGrant(spec, store, client);
		const { expiresAt } = stored;
		if (this.#fresh(expiresAt)) return grant.accessToken;
		// Saves only over the grant this flight read: a reconnect since then wins, and its token is used.
		const save = (document: PkceGrant, until: number | null) =>
			store.credentials.putIfUnchanged(spec.service, stored, document, until);
		const reconnected = async () =>
			(await this.#usableGrant(spec, store, client)).grant.accessToken;
		let answer: TokenAnswer;
		try {
			// `#usableGrant` checked the grant's client ID is this client's, so the secret is its own.
			answer = await this.#token(
				spec.service,
				{
					grant_type: "refresh_token",
					refresh_token: grant.refreshToken,
					client_id: grant.clientId,
				},
				secretFor(spec, client),
			);
		} catch {
			throw new Error(`Could not reach ${spec.service} to refresh its access token`);
		}
		if (answer.ok) {
			const { tokens } = answer;
			const refreshed: PkceGrant = {
				accessToken: tokens.access_token,
				// Spotify's refresh "might not include a new refresh token"; the old one then still works.
				refreshToken: tokens.refresh_token ?? grant.refreshToken,
				scope: tokens.scope ?? grant.scope,
				clientId: grant.clientId,
			};
			if (!(await save(refreshed, this.#now() + tokens.expires_in * 1000))) return reconnected();
			return refreshed.accessToken;
		}
		if (answer.error === "invalid_grant") {
			const message = `${spec.service} no longer accepts this connection; connect again`;
			if (!(await save({ ...grant, failed: { at: this.#now(), message } }, expiresAt))) {
				return reconnected();
			}
			throw authFailure(spec.service, "reconnect", message);
		}
		if (answer.error === "invalid_client") {
			throw authFailure(
				spec.service,
				"misconfigured",
				`${spec.service} doesn't recognise your app's client id; check it under service settings`,
			);
		}
		// A 5xx, or a refusal that isn't the grant's fault: the run fails, and the grant stands.
		throw new Error(`${spec.service} refused to refresh its access token (${refusalOf(answer)})`);
	}

	/** The one place a client secret leaves the server: in the body, to the service's token URL. */
	async #token(
		service: Service,
		form: Record<string, string>,
		clientSecret: string | undefined,
	): Promise<TokenAnswer> {
		const response = await fetch(this.#endpoint(service).tokenUrl, {
			method: "POST",
			headers: {
				"Content-Type": "application/x-www-form-urlencoded",
				Accept: "application/json",
			},
			body: new URLSearchParams(
				clientSecret === undefined ? form : { ...form, client_secret: clientSecret },
			),
			signal: AbortSignal.timeout(timeoutMs),
		});
		const body: unknown = await response.json().catch(() => undefined);
		if (response.ok) {
			const tokens = TokenResponse.safeParse(body);
			if (tokens.success) return { ok: true, tokens: tokens.data };
			return { ok: false, status: response.status, error: undefined };
		}
		return { ok: false, status: response.status, error: TokenError.safeParse(body).data?.error };
	}

	#endpoint(service: Service): OAuthEndpoint {
		const endpoint = this.#endpoints[service];
		if (!endpoint) throw new Error(`No OAuth endpoints are known for ${service}`);
		return endpoint;
	}

	/** Removes and returns a started connect, if it is this account's and still fresh. */
	#take(accountId: string, state: string): PendingConnect | undefined {
		const key = accountKey(accountId, state);
		const pending = this.#pending.get(key);
		this.#pending.delete(key);
		if (!pending || this.#now() - pending.startedAt > PENDING_CONNECT_MS) return undefined;
		return pending;
	}

	#forgetExpired(): void {
		for (const [key, pending] of this.#pending) {
			if (this.#now() - pending.startedAt > PENDING_CONNECT_MS) this.#pending.delete(key);
		}
	}
}

/** A map key scoped to one account, so no account reaches another's entry. */
const accountKey = (accountId: string, part: string) => JSON.stringify([accountId, part]);

/** An OAuth error code as shown to the user: only its own characters, never anything else sent. */
const safeCode = (code: string) => code.replace(/[^a-z_]/gi, "").slice(0, 40) || "an error";

const refusalOf = (answer: Extract<TokenAnswer, { ok: false }>) =>
	answer.error ? safeCode(answer.error) : `HTTP ${answer.status}`;

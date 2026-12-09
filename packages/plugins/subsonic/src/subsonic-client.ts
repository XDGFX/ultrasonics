import { createHash, randomBytes } from "node:crypto";
import { type Log, withMeta } from "@ultrasonics/plugin-sdk";
import { z } from "zod";
import { idSpace } from "./id-space.ts";

/** The plugin's version, which the user agent carries. */
export const pluginVersion = "1.0.0";

/** A timeout is a network error like any other, and nothing retries (spec #256). */
const timeoutMs = 30_000;

/** The most of one response body that is read (#168). */
export const maxResponseBytes = 64 * 1024 * 1024;

/**
 * The Subsonic grant (ADR-0035): no username makes `secret` an API key, and a username makes it
 * that user's password. A regex, not `.url()`: a string format can't be rendered (ADR-0019).
 */
export const grantFields = z.object({
	serverUrl: withMeta(z.string().regex(/^https?:\/\/\S+$/), {
		title: "Server URL",
		description: "The server's address, with its port and any path it is served under.",
		placeholder: "http://192.168.1.10:4533",
	}),
	username: withMeta(z.string().optional(), {
		title: "Username",
		description: "Leave blank when you use an API key.",
	}),
	secret: withMeta(z.string().min(1), {
		title: "API key or password",
		description:
			'An API key is safer, and Navidrome makes one under the user menu, "Players & API keys". Without a username this is read as an API key.',
		secret: true,
	}),
	verifyTls: withMeta(z.boolean().default(true), {
		title: "Verify the TLS certificate",
		description: "Turn off for a self-signed certificate.",
	}),
});
export type SubsonicGrant = z.output<typeof grantFields>;

/**
 * Why a request failed. `invalid-credentials`: the server refused the key or password (Subsonic
 * error 40 or 44). `unreachable`: no answer at all. `misconfigured`: the server doesn't take this
 * kind of credential, or the server URL redirects. `service-error`: any other refusal.
 */
export type SubsonicErrorCode =
	| "invalid-credentials"
	| "unreachable"
	| "service-error"
	| "misconfigured";

export class SubsonicError extends Error {
	/** The HTTP status, when that is what refused the request. */
	readonly status: number | undefined;
	/** The Subsonic error code, when the server answered with one. */
	readonly subsonicCode: number | undefined;

	constructor(
		readonly code: SubsonicErrorCode,
		message: string,
		cause: { status?: number; subsonicCode?: number } = {},
	) {
		super(message);
		this.name = "SubsonicError";
		this.status = cause.status;
		this.subsonicCode = cause.subsonicCode;
	}
}

/** A song as the API lists it (OpenSubsonic's `Child`): the fields the song mapping reads. */
export const Child = z.object({
	id: z.string(),
	isDir: z.boolean().optional(),
	title: z.string().optional(),
	album: z.string().optional(),
	artist: z.string().optional(),
	artists: z.array(z.object({ name: z.string().optional() })).optional(),
	duration: z.number().optional(),
	year: z.number().optional(),
	isrc: z.array(z.string()).optional(),
	musicBrainzId: z.string().optional(),
	explicitStatus: z.string().optional(),
});
export type Child = z.output<typeof Child>;

const SubsonicPlaylist = z.object({
	id: z.string(),
	name: z.string(),
	comment: z.string().optional(),
	owner: z.string().optional(),
	/** OpenSubsonic's flag for a playlist the user can't write, which Gonic doesn't send. */
	readonly: z.boolean().optional(),
});
export type SubsonicPlaylist = z.output<typeof SubsonicPlaylist>;

/** What every answer is wrapped in. An error arrives as HTTP 200 with `status: "failed"`. */
const Envelope = z.object({
	"subsonic-response": z.looseObject({
		status: z.enum(["ok", "failed"]),
		error: z.object({ code: z.number() }).optional(),
	}),
});

const Extensions = z
	.object({ openSubsonicExtensions: z.array(z.object({ name: z.string() })) })
	.transform((body) => new Set(body.openSubsonicExtensions.map((extension) => extension.name)));

const Ping = z.object({
	openSubsonic: z.boolean().optional(),
	type: z.string().optional(),
	serverVersion: z.string().optional(),
});

/** Navidrome leaves an empty list out of its JSON rather than sending `[]`. */
const Playlists = z
	.object({ playlists: z.object({ playlist: z.array(SubsonicPlaylist).optional() }) })
	.transform((body) => body.playlists.playlist ?? []);

const PlaylistEntries = z
	.object({ playlist: z.object({ entry: z.array(Child).optional() }) })
	.transform((body) => body.playlist.entry ?? []);

/** Navidrome leaves `song` out of an empty result rather than sending `[]`. */
const SearchedSongs = z
	.object({ searchResult3: z.object({ song: z.array(Child).optional() }) })
	.transform((body) => body.searchResult3.song ?? []);

/** `count` is optional in the API, and is what was found at the last scan. */
const ScanStatus = z
	.object({ scanStatus: z.object({ count: z.number().optional() }) })
	.transform((body) => body.scanStatus.count);

/** `createPlaylist` has answered with the playlist since API 1.14.0; one that names none can't be followed. */
const CreatedPlaylist = z
	.object({ playlist: z.object({ id: z.string() }) })
	.transform((body) => body.playlist.id);

const TokenInfo = z
	.object({ tokenInfo: z.object({ username: z.string() }) })
	.transform((body) => body.tokenInfo.username);

/** A write whose answer holds nothing this plugin reads. */
const Anything = z.unknown();

/** A request's own parameters. A list is sent once per entry, in order, as `songId` is. */
type RequestParameters = Record<string, string | readonly string[]>;

/** The sign-in parameters of one request. */
type Credentials = { apiKey: string } | { u: string; t: string; s: string };

/**
 * One Subsonic-compatible server, spoken to over its REST API. No message names a URL with a
 * query or repeats a credential, so neither a log line nor an error carries one.
 */
export class SubsonicClient {
	readonly #base: URL;
	readonly #grant: SubsonicGrant;
	/** The user to sign in as with a password; `undefined` makes the secret an API key. */
	readonly #username: string | undefined;
	/** Whether signed-in requests travel as form `POST`s, which keeps credentials out of URLs. */
	#formPost = false;
	#openSubsonic = false;
	/** The ID space of this server's song and playlist ids. */
	readonly idSpace: string;

	private constructor(grant: SubsonicGrant, base: URL) {
		this.#grant = grant;
		this.#username = grant.username?.trim() || undefined;
		// Each request's URL is resolved against this, which drops any query or fragment it has.
		if (!base.pathname.endsWith("/")) base.pathname += "/";
		this.#base = base;
		this.idSpace = idSpace(base.href);
	}

	/**
	 * Learns what the server offers, then signs in once with a `ping`; throws a `SubsonicError` if
	 * it can't. The sign-in method comes from the grant and the probe, never from trying one and
	 * then another: each wrong guess would count towards a lockout (spec #256, decision 5).
	 */
	static async connect(grant: SubsonicGrant, log: Log): Promise<SubsonicClient> {
		// The grant's pattern admits what isn't an address, such as a port that is no number.
		const base = URL.parse(grant.serverUrl);
		if (base === null) {
			throw new SubsonicError(
				"misconfigured",
				"The server URL isn't an address. Check it in the Subsonic connection.",
			);
		}
		const client = new SubsonicClient(grant, base);
		const extensions = await client.#extensions();
		if (client.#username === undefined && !extensions.has("apiKeyAuthentication")) {
			throw new SubsonicError(
				"misconfigured",
				"This server doesn't take API keys. Enter your username, and your password in place of the key.",
			);
		}
		client.#formPost = extensions.has("formPost");
		const server = await client.#request(Ping, "ping");
		client.#openSubsonic = server.openSubsonic === true;
		// The server's own words, so cut short: what answers is untrusted (#168).
		const name = [server.type, server.serverVersion]
			.flatMap((part) => (part ? [part.slice(0, 64)] : []))
			.join(" ");
		log.debug(
			`Connected to ${name || "a Subsonic server"} at ${client.#base.origin}, ${client.#openSubsonic ? "with" : "without"} OpenSubsonic`,
		);
		return client;
	}

	/** Whether the server answered `ping` as an OpenSubsonic server. */
	get openSubsonic(): boolean {
		return this.#openSubsonic;
	}

	/** Whether signed-in requests travel as form `POST`s, which have no URL length to keep under. */
	get formPost(): boolean {
		return this.#formPost;
	}

	/**
	 * The user signed in as: the grant's, or with an API key the one `tokenInfo` names. `undefined`
	 * when the server can't say. A refused key still throws.
	 */
	async username(): Promise<string | undefined> {
		if (this.#username !== undefined) return this.#username;
		try {
			return await this.#request(TokenInfo, "tokenInfo");
		} catch (error) {
			if (error instanceof SubsonicError && error.code !== "invalid-credentials") return undefined;
			throw error;
		}
	}

	/** Every playlist the server lists for the user: their own and other users' public ones. */
	async playlists(): Promise<SubsonicPlaylist[]> {
		return this.#request(Playlists, "getPlaylists");
	}

	/** One playlist's songs, in order. The API has no paging here. */
	async playlistEntries(id: string): Promise<Child[]> {
		return this.#request(PlaylistEntries, "getPlaylist", { id });
	}

	/**
	 * One page of every song in the library, from `offset`. The query is the two-character `""`,
	 * which Navidrome and Gonic both read as "everything"; `search3` can look nothing up by ISRC.
	 */
	async librarySongs(offset: number, count: number): Promise<Child[]> {
		return this.#request(SearchedSongs, "search3", {
			query: '""',
			artistCount: "0",
			albumCount: "0",
			songCount: String(count),
			songOffset: String(offset),
		});
	}

	/**
	 * How many songs the server says its library holds, from `getScanStatus`, or `undefined` when it
	 * doesn't say or refuses to: the read's own count then stands in.
	 */
	async songCount(): Promise<number | undefined> {
		try {
			return await this.#request(ScanStatus, "getScanStatus");
		} catch (error) {
			if (error instanceof SubsonicError && error.code === "service-error") return undefined;
			throw error;
		}
	}

	/** Creates a playlist holding `songIds` in order, and answers its id. */
	async createPlaylist(name: string, songIds: readonly string[]): Promise<string> {
		return this.#request(CreatedPlaylist, "createPlaylist", { name, songId: songIds });
	}

	/** Adds `songIds` at the end of a playlist, in order. */
	async addToPlaylist(playlistId: string, songIds: readonly string[]): Promise<void> {
		await this.#request(Anything, "updatePlaylist", { playlistId, songIdToAdd: songIds });
	}

	async setPlaylistComment(playlistId: string, comment: string): Promise<void> {
		await this.#request(Anything, "updatePlaylist", { playlistId, comment });
	}

	/**
	 * Replaces every song a playlist holds with `songIds`, in one request. It sends neither an
	 * empty list nor a `name`, which Navidrome and Gonic each treat in opposite ways.
	 */
	async replacePlaylistSongs(playlistId: string, songIds: readonly string[]): Promise<void> {
		if (songIds.length === 0) throw new Error("A playlist is never replaced with no songs");
		await this.#request(Anything, "createPlaylist", { playlistId, songId: songIds });
	}

	/**
	 * The OpenSubsonic extensions the server lists, asked for without credentials. Only a server
	 * that doesn't answer or that redirects fails here: any other failure is what a server without
	 * OpenSubsonic gives.
	 */
	async #extensions(): Promise<Set<string>> {
		try {
			return await this.#request(Extensions, "getOpenSubsonicExtensions", {}, false);
		} catch (error) {
			if (!(error instanceof SubsonicError)) throw error;
			const answered = error.code === "service-error" || error.subsonicCode !== undefined;
			if (answered) return new Set();
			throw error;
		}
	}

	/** A fresh salt for every request, so no token is sent twice. */
	#credentials(): Credentials {
		if (this.#username === undefined) return { apiKey: this.#grant.secret };
		const salt = randomBytes(8).toString("hex");
		const token = createHash("md5").update(`${this.#grant.secret}${salt}`).digest("hex");
		return { u: this.#username, t: token, s: salt };
	}

	/** Sends one request and reads its answer as `schema`; every failure is a `SubsonicError`. */
	async #request<T extends z.ZodType>(
		schema: T,
		endpoint: string,
		parameters: RequestParameters = {},
		signedIn = true,
	): Promise<z.output<T>> {
		const credentials = signedIn ? this.#credentials() : undefined;
		const body = await this.#send(endpoint, parameters, credentials);
		const envelope = Envelope.safeParse(body);
		if (!envelope.success) {
			// Spike only: what a Windows run received.
			console.error("SPIKE-DIAG envelope", endpoint, JSON.stringify(body).slice(0, 600), JSON.stringify(envelope.error.issues).slice(0, 600));
			throw this.#unreadable(endpoint);
		}
		const response = envelope.data["subsonic-response"];
		if (response.status === "failed") {
			if (response.error === undefined) throw this.#unreadable(endpoint);
			throw this.#refused(endpoint, response.error.code);
		}
		const parsed = schema.safeParse(response);
		if (!parsed.success) throw this.#unreadable(endpoint);
		return parsed.data;
	}

	async #send(
		endpoint: string,
		parameters: RequestParameters,
		credentials: Credentials | undefined,
	): Promise<unknown> {
		const url = new URL(`rest/${endpoint}.view`, this.#base);
		// No version in `c`: Navidrome ties a player's settings to the username, `c` and the user agent.
		const fields = new URLSearchParams({ v: "1.16.1", c: "ultrasonics", f: "json" });
		for (const [name, value] of Object.entries(parameters)) {
			for (const one of typeof value === "string" ? [value] : value) fields.append(name, one);
		}
		for (const [name, value] of Object.entries(credentials ?? {})) fields.set(name, value);
		const asForm = credentials !== undefined && this.#formPost;
		if (!asForm) url.search = fields.toString();
		let response: Response;
		try {
			response = await fetch(url, {
				method: asForm ? "POST" : "GET",
				headers: { Accept: "application/json", "User-Agent": `ultrasonics/${pluginVersion}` },
				...(asForm ? { body: fields } : {}),
				// Following a redirect would hand the credentials on.
				redirect: "manual",
				signal: AbortSignal.timeout(timeoutMs),
				tls: { rejectUnauthorized: this.#grant.verifyTls },
			});
		} catch (error) {
			throw this.#unreachable(endpoint, error, credentials);
		}
		if (response.status >= 300 && response.status < 400) {
			throw new SubsonicError(
				"misconfigured",
				// Never names the redirect's target, which is the answer's own content.
				`${this.#server()} redirected ${endpoint}; enter the address the server answers on`,
				{ status: response.status },
			);
		}
		if (!response.ok) {
			throw new SubsonicError(
				"service-error",
				`${this.#server()} answered ${endpoint} with HTTP ${response.status}`,
				{ status: response.status },
			);
		}
		let text: string;
		try {
			text = await this.#readCapped(response, endpoint);
		} catch (error) {
			// A body cut off partway, by a reset or the timeout, is no answer at all.
			throw error instanceof SubsonicError
				? error
				: this.#unreachable(endpoint, error, credentials);
		}
		try {
			return JSON.parse(text) as unknown;
		} catch {
			console.error("SPIKE-DIAG json", endpoint, response.status, JSON.stringify([...response.headers]), JSON.stringify(text.slice(0, 300)));
			throw this.#unreadable(endpoint);
		}
	}

	/** The body as text, failing once it passes `maxResponseBytes` rather than reading on. */
	async #readCapped(response: Response, endpoint: string): Promise<string> {
		if (response.body === null) return "";
		const reader = response.body.getReader();
		const chunks: Uint8Array[] = [];
		let length = 0;
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			length += value.byteLength;
			if (length > maxResponseBytes) {
				await reader.cancel().catch(() => {});
				throw new SubsonicError(
					"service-error",
					`${this.#server()} answered ${endpoint} with more than ${maxResponseBytes / 1024 / 1024} MiB`,
				);
			}
			chunks.push(value);
		}
		return new TextDecoder().decode(Buffer.concat(chunks));
	}

	/** The server by its origin alone: the path and anything pasted after it stay out of messages. */
	#server(): string {
		return `The Subsonic server at ${this.#base.origin}`;
	}

	/** A Subsonic error, by its code. The server's own message is never repeated. */
	#refused(endpoint: string, code: number): SubsonicError {
		const withKey = this.#username === undefined;
		const where = `(${endpoint}, error ${code})`;
		if (code === 40 || code === 44) {
			return new SubsonicError(
				"invalid-credentials",
				`${this.#server()} refused the ${withKey ? "API key" : "password"} ${where}. Re-enter it in the Subsonic connection. Some servers refuse every sign-in for a short while after several wrong ones.`,
				{ subsonicCode: code },
			);
		}
		if (code >= 41 && code <= 43) {
			const instead = withKey
				? "Enter your username, and your password in place of the key."
				: "Enter an API key, and leave the username blank.";
			return new SubsonicError(
				"misconfigured",
				`${this.#server()} doesn't take ${withKey ? "an API key" : "a password"} for this user ${where}. ${instead}`,
				{ subsonicCode: code },
			);
		}
		return new SubsonicError(
			"service-error",
			`${this.#server()} answered ${endpoint} with error ${code}`,
			{ subsonicCode: code },
		);
	}

	/** One message for any answer that isn't a Subsonic response, so what answered can't be told apart by it. */
	#unreadable(endpoint: string): SubsonicError {
		return new SubsonicError(
			"service-error",
			`${this.#server()} answered ${endpoint} with something that isn't a Subsonic response`,
		);
	}

	/** A message from the runtime may quote what it was given; no credential is ever repeated. */
	#unreachable(
		endpoint: string,
		error: unknown,
		credentials: Credentials | undefined,
	): SubsonicError {
		// A quoted URL loses its query, which is where a `GET` carries the credentials.
		let reason = (error instanceof Error ? error.message : String(error)).replace(/\?\S*/g, "");
		const secrets = [this.#grant.secret];
		if (credentials !== undefined && "t" in credentials) secrets.push(credentials.t, credentials.s);
		for (const secret of secrets) reason = reason.replaceAll(secret, "[secret]");
		return new SubsonicError(
			"unreachable",
			`Could not reach the Subsonic server at ${this.#base.origin} (${endpoint}): ${reason}`,
		);
	}
}

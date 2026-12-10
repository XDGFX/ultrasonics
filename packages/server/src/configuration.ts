import { isIP } from "node:net";
import { join } from "node:path";
import { type EncryptionKey, resolveEncryptionKey } from "@ultrasonics/db";
import { z } from "zod";
import { ProxyUserHeader } from "./api.ts";
import type { ConfiguredAuthSource } from "./auth-source-setting.ts";
import { DEFAULT_PORT } from "./default-port.ts";
import { parseIpRange } from "./ip-range.ts";

/** ADR-0015 §2: `oauth` stays a valid value; Phase 1 refuses to boot with it. */
export const AuthSource = z.enum(["bootstrapped", "proxy", "oauth"]);
export type AuthSource = z.infer<typeof AuthSource>;

/** Named apart from {@link V1_DATABASE_FILE}, which shares the data directory under Docker. */
export const DATABASE_FILE = "ultrasonics-v2.db";

/** Where v1 keeps its database, which the importer reads and never changes (ADR-0017 §1). */
export const V1_DATABASE_FILE = "ultrasonics.db";

// Phase 5 must lock down `PUT /api/services/:service/client` before lifting this refusal: under
// `oauth`, any hosted account could replace the operator's client for everyone.
export const HOSTED_LOGIN_REFUSAL =
	"AUTH_SOURCE=oauth is not available yet: hosted login arrives with the hosted tier. Use bootstrapped or proxy.";

export const HOST_REFUSAL =
	"HOST must be an IP address to listen on, such as 0.0.0.0 for every network or 127.0.0.1 for this computer only";

export interface Configuration {
	encryptionKey: EncryptionKey;
	/**
	 * What `AUTH_SOURCE`, `TRUSTED_PROXIES` and `PROXY_USER_HEADER` set. Each is optional, and fixes
	 * its field over the stored setting (ADR-0043 §2).
	 */
	authSource: ConfiguredAuthSource;
	dataDir: string;
	databasePath: string;
	port: number;
	/** `HOST`: the address to listen on, which wins over the stored network access choice. */
	host?: string;
	/**
	 * `UPDATE_CHECK`, when set: whether the install asks GitHub daily for newer releases, over the
	 * switch on the settings screen (ADR-0046).
	 */
	updateCheck?: boolean;
	/** `ULTRASONICS_INSTALL=docker`, which the image sets: it updates by pulling a new image. */
	docker: boolean;
}

/** One setting boot cannot accept, with what the operator should do about it. */
export interface ConfigurationProblem {
	setting: string;
	message: string;
}

export type ConfigurationResult =
	| { ok: true; configuration: Configuration }
	| { ok: false; problems: ConfigurationProblem[] };

const AUTH_SOURCE_CHOICES = `Set AUTH_SOURCE to one of:
  bootstrapped  no login: whoever reaches the app is its owner. For a trusted network.
  proxy         a reverse proxy in front (Authelia, Authentik) logs people in; set TRUSTED_PROXIES too.`;

/**
 * Parses the environment before anything else happens (ADR-0015 §1). Every problem is collected,
 * so a fix needs one restart, not one per setting. Nothing here is required (ADR-0043): whether
 * `proxy` has its trusted proxies is boot's to check, once the stored setting is read.
 */
export async function parseConfiguration(
	env: Record<string, string | undefined>,
	defaults: { dataDir: string },
): Promise<ConfigurationResult> {
	const problems: ConfigurationProblem[] = [];
	/** A setting's value, with blank read as unset. */
	const setting = (name: string) => env[name]?.trim() || undefined;
	const dataDir = setting("DATA_DIR") ?? defaults.dataDir;
	const databasePath = join(dataDir, DATABASE_FILE);

	const key = await resolveEncryptionKey(env.ENCRYPTION_KEY, databasePath);
	if (!key.ok) problems.push({ setting: "ENCRYPTION_KEY", message: key.error.message });

	const authSource: ConfiguredAuthSource = {};
	const sourceText = setting("AUTH_SOURCE");
	if (sourceText !== undefined) {
		const source = AuthSource.safeParse(sourceText);
		if (!source.success) {
			problems.push({
				setting: "AUTH_SOURCE",
				message: `AUTH_SOURCE "${env.AUTH_SOURCE}" is not a session source. ${AUTH_SOURCE_CHOICES}`,
			});
		} else if (source.data === "oauth") {
			problems.push({ setting: "AUTH_SOURCE", message: HOSTED_LOGIN_REFUSAL });
		} else {
			authSource.source = source.data;
		}
	}

	const proxyEntries = (env.TRUSTED_PROXIES ?? "")
		.split(",")
		.map((entry) => entry.trim())
		.filter((entry) => entry !== "");
	const unparsed = proxyEntries.filter((entry) => !parseIpRange(entry));
	if (unparsed.length > 0) {
		problems.push({
			setting: "TRUSTED_PROXIES",
			message: `TRUSTED_PROXIES must be comma-separated addresses or CIDRs; these are neither: ${unparsed.join(", ")}`,
		});
	} else if (proxyEntries.length > 0) {
		authSource.trustedProxies = proxyEntries;
	}

	const headerText = setting("PROXY_USER_HEADER");
	if (headerText !== undefined) {
		const header = ProxyUserHeader.safeParse(headerText);
		if (header.success) authSource.proxyUserHeader = header.data;
		else {
			for (const issue of header.error.issues) {
				problems.push({ setting: "PROXY_USER_HEADER", message: issue.message });
			}
		}
	}

	const port = z.coerce
		.number()
		.int()
		.min(0)
		.max(65_535)
		.safeParse(env.PORT ?? DEFAULT_PORT);
	if (!port.success) {
		problems.push({ setting: "PORT", message: `PORT must be a port number, not "${env.PORT}"` });
	}

	const host = setting("HOST");
	if (host !== undefined && isIP(host) === 0) {
		problems.push({ setting: "HOST", message: HOST_REFUSAL });
	}

	// A typo refuses boot: `UPDATE_CHECK=false` must never leave the check on.
	const updateCheck = setting("UPDATE_CHECK");
	if (updateCheck !== undefined && updateCheck !== "on" && updateCheck !== "off") {
		problems.push({
			setting: "UPDATE_CHECK",
			message: `UPDATE_CHECK must be on or off, not "${updateCheck}"`,
		});
	}

	if (problems.length > 0 || !key.ok || !port.success) {
		return { ok: false, problems };
	}
	return {
		ok: true,
		configuration: {
			encryptionKey: key.key,
			authSource,
			dataDir,
			databasePath,
			port: port.data,
			...(host === undefined ? {} : { host }),
			...(updateCheck === undefined ? {} : { updateCheck: updateCheck === "on" }),
			docker: setting("ULTRASONICS_INSTALL") === "docker",
		},
	};
}

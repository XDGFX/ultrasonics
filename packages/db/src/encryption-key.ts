import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { holdsEncryptedData } from "./encrypted-data.ts";

/** The AES-256-GCM key credentials are encrypted with. Opaque and non-extractable. */
export type EncryptionKey = CryptoKey;

export const AUTO_KEY_FILE = "ultrasonics.key";

const HEX_KEY = /^[0-9a-f]{64}$/i;

/** Why no key resolved. Neither message holds a key: a key in a log ends up in bug reports. */
export class EncryptionKeyError extends Error {
	override readonly name = "EncryptionKeyError";

	constructor(
		readonly reason: "malformed" | "lost",
		/** The key file beside the database, which the message names. */
		keyFile: string,
	) {
		const dataDir = dirname(keyFile);
		super(
			reason === "malformed"
				? `ENCRYPTION_KEY must be 64 hex characters, such as the output of openssl rand -hex 32. Or leave it unset, and ultrasonics keeps a key it makes in ${keyFile}.`
				: `The database holds encrypted connections, but there's no key file at ${keyFile} and ENCRYPTION_KEY doesn't give a key. A new key couldn't read them, so ultrasonics won't make one. Put ultrasonics.key back from your backup of ${dataDir}, or set ENCRYPTION_KEY to the key you used before. If the key is lost for good, set ENCRYPTION_KEY to a new one from openssl rand -hex 32 and connect each service again.`,
		);
	}
}

export type ResolvedEncryptionKey =
	| { ok: true; key: EncryptionKey }
	| { ok: false; error: EncryptionKeyError };

function generateHexKey(): string {
	return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
}

function importHexKey(hex: string): Promise<CryptoKey> {
	return crypto.subtle.importKey("raw", Buffer.from(hex, "hex"), "AES-GCM", false, [
		"encrypt",
		"decrypt",
	]);
}

function readKeyFile(file: string): string {
	const hex = readFileSync(file, "utf8").trim();
	// A corrupt key file is not a configuration choice, so it is never replaced.
	if (!HEX_KEY.test(hex)) throw new Error(`The key file ${file} does not hold 64 hex characters`);
	return hex;
}

function createKeyFile(file: string): string {
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, `${generateHexKey()}\n`, { mode: 0o600, flag: "wx" });
	chmodSync(file, 0o600);
	return readKeyFile(file);
}

/**
 * Resolves `ENCRYPTION_KEY` by ADR-0043 §1's rules, in order: a given key; a malformed one refused;
 * unset, blank or `auto` reads the key file beside the database; with no key file, a database
 * holding encrypted data is refused as a lost key; otherwise a `0600` key file is made.
 */
export async function resolveEncryptionKey(
	value: string | undefined,
	databasePath: string,
): Promise<ResolvedEncryptionKey> {
	const trimmed = value?.trim() ?? "";
	const keyFile = join(dirname(databasePath), AUTO_KEY_FILE);
	if (trimmed !== "" && trimmed !== "auto") {
		if (!HEX_KEY.test(trimmed)) {
			return { ok: false, error: new EncryptionKeyError("malformed", keyFile) };
		}
		return { ok: true, key: await importHexKey(trimmed) };
	}
	if (existsSync(keyFile)) return { ok: true, key: await importHexKey(readKeyFile(keyFile)) };
	if (holdsEncryptedData(databasePath)) {
		return { ok: false, error: new EncryptionKeyError("lost", keyFile) };
	}
	return { ok: true, key: await importHexKey(createKeyFile(keyFile)) };
}

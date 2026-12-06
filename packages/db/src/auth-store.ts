import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { affectedRows } from "./affected-rows.ts";
import { connectionOf, type OpenDatabase } from "./connection.ts";
import { CURRENT_KEY_VERSION, decryptCredential, encryptCredential } from "./credential-cipher.ts";
import { JsonObject, type JsonValue } from "./json.ts";
import { accounts, instanceSettings } from "./schema.ts";

/** A sealed setting's row value: the credential cipher's output, in base64. */
const SealedSetting = z.strictObject({ keyVersion: z.number().int(), sealed: z.base64() });

/**
 * The narrow auth store (ADR-0009 §4): the install's account and operator-owned instance settings.
 * Lint allows this subpath only in the session middleware and boot.
 */
export function authStore(handle: OpenDatabase) {
	const { db, encryptionKey } = connectionOf(handle);
	const settings = {
		async get(key: string): Promise<JsonValue | undefined> {
			return db
				.select({ value: instanceSettings.value })
				.from(instanceSettings)
				.where(eq(instanceSettings.key, key))
				.get()?.value;
		},
		async put(key: string, value: JsonValue): Promise<void> {
			db.insert(instanceSettings)
				.values({ key, value })
				.onConflictDoUpdate({ target: instanceSettings.key, set: { value } })
				.run();
		},
	};
	return {
		/** The install's one account: the first created, which the open step guarantees exists. */
		async installAccount(): Promise<string> {
			const row = db
				.select({ id: accounts.id })
				.from(accounts)
				.orderBy(asc(accounts.createdAt), asc(accounts.id))
				.limit(1)
				.get();
			if (!row) throw new Error("No account exists; the database was not opened by openDatabase");
			return row.id;
		},
		instanceSettings: {
			...settings,
			/** Encrypts `document` with the credential cipher, as a grant is (ADR-0009 §6). */
			async putSealed(key: string, document: JsonObject): Promise<void> {
				const sealed = await encryptCredential(encryptionKey, JsonObject.parse(document));
				await settings.put(key, {
					keyVersion: CURRENT_KEY_VERSION,
					sealed: sealed.toString("base64"),
				});
			},
			/**
			 * The document `putSealed` stored, or `undefined` when the key is unset or its row was not
			 * written sealed. Throws `CredentialKeyMismatchError` when `ENCRYPTION_KEY` has changed.
			 */
			async getSealed(key: string): Promise<JsonObject | undefined> {
				const envelope = SealedSetting.safeParse(await settings.get(key));
				if (!envelope.success) return undefined;
				return decryptCredential(encryptionKey, key, Buffer.from(envelope.data.sealed, "base64"));
			},
			/** Writes only a key not yet set, and returns whether it wrote. */
			async putIfAbsent(key: string, value: JsonValue): Promise<boolean> {
				const written = db
					.insert(instanceSettings)
					.values({ key, value })
					.onConflictDoNothing()
					.returning({ key: instanceSettings.key });
				return affectedRows(written) > 0;
			},
			async remove(key: string): Promise<boolean> {
				const removed = db
					.delete(instanceSettings)
					.where(eq(instanceSettings.key, key))
					.returning({ key: instanceSettings.key });
				return affectedRows(removed) > 0;
			},
		},
	};
}

export type AuthStore = ReturnType<typeof authStore>;

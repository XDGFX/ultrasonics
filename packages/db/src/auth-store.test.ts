import { describe, expect, test } from "bun:test";
import { CredentialKeyMismatchError, openDatabase } from "@ultrasonics/db";
import { authStore } from "@ultrasonics/db/auth-store";
import { CURRENT_KEY_VERSION } from "./credential-cipher.ts";
import { keyFrom, useTempDir, useTwoAccounts, withRawSqlite } from "./test-support.ts";

describe("authStore.instanceSettings, sealed", () => {
	const tempDir = useTempDir();
	const twoAccounts = useTwoAccounts(tempDir);
	const client = {
		clientId: "id.apps.googleusercontent.com",
		clientSecret: "plaintext-client-secret-789",
	};
	const rowOf = (path: string, key: string) =>
		withRawSqlite(path, (raw) =>
			raw
				.query<{ value: string }, [string]>("SELECT value FROM instance_settings WHERE key = ?")
				.get(key),
		);

	test("stores a document as an encrypted envelope and reads it back whole", async () => {
		const { db, path } = await twoAccounts();
		const settings = authStore(db).instanceSettings;

		await settings.putSealed("oauth-client:youtube", client);

		const row = rowOf(path, "oauth-client:youtube");
		expect(row?.value).not.toContain(client.clientSecret);
		const envelope = JSON.parse(row?.value ?? "null") as Record<string, unknown>;
		expect(Object.keys(envelope).sort()).toEqual(["keyVersion", "sealed"]);
		expect(envelope.keyVersion).toBe(CURRENT_KEY_VERSION);
		expect(Buffer.from(String(envelope.sealed), "base64").includes(client.clientSecret)).toBe(
			false,
		);
		expect(await settings.getSealed("oauth-client:youtube")).toEqual(client);
	});

	test("reads an unset key, or a row not written sealed, as absent", async () => {
		const { db } = await twoAccounts();
		const settings = authStore(db).instanceSettings;
		expect(await settings.getSealed("oauth-client:youtube")).toBeUndefined();

		await settings.put("oauth-client:youtube", client);
		expect(await settings.getSealed("oauth-client:youtube")).toBeUndefined();
	});

	test("reading with a different key throws, naming the setting", async () => {
		const { db, path } = await twoAccounts();
		await authStore(db).instanceSettings.putSealed("oauth-client:youtube", client);
		db.close();

		const reopened = await openDatabase({ path, encryptionKey: await keyFrom("1".repeat(64)) });
		try {
			const reading = authStore(reopened).instanceSettings.getSealed("oauth-client:youtube");
			await expect(reading).rejects.toBeInstanceOf(CredentialKeyMismatchError);
			await expect(reading).rejects.toHaveProperty("service", "oauth-client:youtube");
			await expect(reading).rejects.not.toHaveProperty(
				"message",
				expect.stringContaining(client.clientSecret),
			);
		} finally {
			reopened.close();
		}
	});
});

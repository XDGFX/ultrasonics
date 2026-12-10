import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	AUTO_KEY_FILE,
	EncryptionKeyError,
	holdsEncryptedData,
	openDatabase,
	resolveEncryptionKey,
} from "@ultrasonics/db";
import { authStore } from "@ultrasonics/db/auth-store";
import { keyFrom, TEST_KEY_HEX, useTempDir, withRawSqlite } from "./test-support.ts";

const HEX_64 = /[0-9a-f]{64}/i;

describe("resolveEncryptionKey", () => {
	const tempDir = useTempDir();
	const databasePath = () => join(tempDir(), "ultrasonics.db");
	const keyFile = () => join(tempDir(), AUTO_KEY_FILE);

	/** A database written under a given key, so no key file sits beside it. */
	async function databaseHolding(
		write: (db: Awaited<ReturnType<typeof openDatabase>>) => Promise<void>,
	) {
		const db = await openDatabase({
			path: databasePath(),
			encryptionKey: await keyFrom(TEST_KEY_HEX),
		});
		try {
			await write(db);
		} finally {
			db.close();
		}
	}

	const refusal = async (value: string | undefined) => {
		const resolved = await resolveEncryptionKey(value, databasePath());
		if (resolved.ok) throw new Error("expected a refusal");
		expect(resolved.error).toBeInstanceOf(EncryptionKeyError);
		expect(resolved.error.message).not.toMatch(HEX_64);
		return resolved.error;
	};

	test.each([
		["unset", undefined],
		["blank", "  "],
		["auto", "auto"],
	] as const)(
		"%s makes a 0600 key file on an empty directory and reads it back after",
		async (_, value) => {
			const first = await resolveEncryptionKey(value, databasePath());
			const written = readFileSync(keyFile(), "utf8");

			const second = await resolveEncryptionKey(value, databasePath());

			expect(first.ok && second.ok).toBe(true);
			// Windows has no mode bits to set; there the folder's access list guards the key.
			if (process.platform !== "win32") expect(statSync(keyFile()).mode & 0o777).toBe(0o600);
			expect(written.trim()).toMatch(/^[0-9a-f]{64}$/);
			expect(readFileSync(keyFile(), "utf8")).toBe(written);
		},
	);

	test("an existing key file is read when unset, even over encrypted data", async () => {
		await databaseHolding((db) => authStore(db).instanceSettings.putSealed("secret", { a: 1 }));
		writeFileSync(keyFile(), `${TEST_KEY_HEX}\n`, { mode: 0o600 });

		const resolved = await resolveEncryptionKey(undefined, databasePath());

		expect(resolved.ok).toBe(true);
		expect(readFileSync(keyFile(), "utf8")).toBe(`${TEST_KEY_HEX}\n`);
	});

	test("a given hex key wins over a key file, and creates none", async () => {
		const given = await resolveEncryptionKey("aB".repeat(32), databasePath());
		expect(given.ok).toBe(true);
		expect(existsSync(keyFile())).toBe(false);

		writeFileSync(keyFile(), "not a key\n");
		expect((await resolveEncryptionKey("aB".repeat(32), databasePath())).ok).toBe(true);
	});

	test.each([
		["too short", "ab".repeat(31)],
		["not hex", "zz".repeat(32)],
		["a key and more", `${"ab".repeat(32)}0`],
	])("a %s value is malformed, naming the key file and no key", async (_, value) => {
		const error = await refusal(value);

		expect(error.reason).toBe("malformed");
		expect(error.message).toContain(keyFile());
		expect(existsSync(keyFile())).toBe(false);
	});

	describe("with no key given and no key file", () => {
		test.each([
			["unset", undefined],
			["auto", "auto"],
		] as const)("%s refuses as lost when the database holds a grant", async (_, value) => {
			await databaseHolding(async (db) => {
				const mine = await authStore(db).installAccount();
				await db.storeFor(mine).credentials.put("spotify", { accessToken: "a" }, null);
			});

			const error = await refusal(value);

			expect(error.reason).toBe("lost");
			expect(error.message).toContain(keyFile());
			expect(existsSync(keyFile())).toBe(false);
		});

		test.each([
			["unset", undefined],
			["auto", "auto"],
		] as const)(
			"%s refuses as lost when the database holds only a sealed instance setting",
			async (_, value) => {
				await databaseHolding((db) =>
					authStore(db).instanceSettings.putSealed("oauth-client:youtube", { clientId: "x" }),
				);

				expect((await refusal(value)).reason).toBe("lost");
			},
		);

		test("a key is made when the database holds only unsealed instance settings", async () => {
			await databaseHolding((db) =>
				authStore(db).instanceSettings.put("exposure", { at: 1, address: "x" }),
			);

			expect((await resolveEncryptionKey(undefined, databasePath())).ok).toBe(true);
			expect(existsSync(keyFile())).toBe(true);
		});

		test("a key is made when the database has no tables", async () => {
			withRawSqlite(databasePath(), () => undefined);

			expect((await resolveEncryptionKey(undefined, databasePath())).ok).toBe(true);
		});
	});
});

describe("holdsEncryptedData", () => {
	const tempDir = useTempDir();
	const databasePath = () => join(tempDir(), "ultrasonics.db");

	test("is false with no file, and makes none", () => {
		expect(holdsEncryptedData(databasePath())).toBe(false);
		expect(existsSync(databasePath())).toBe(false);
	});

	test("is false for a v1-shaped file, whose tables are not v2's", () => {
		withRawSqlite(databasePath(), (raw) => raw.run("CREATE TABLE applets (id TEXT, data TEXT)"));

		expect(holdsEncryptedData(databasePath())).toBe(false);
	});

	test("leaves the database file byte for byte unchanged", async () => {
		const db = await openDatabase({
			path: databasePath(),
			encryptionKey: await keyFrom(TEST_KEY_HEX),
		});
		await authStore(db).instanceSettings.putSealed("secret", { a: 1 });
		db.close();
		const before = readFileSync(databasePath());

		expect(holdsEncryptedData(databasePath())).toBe(true);
		expect(readFileSync(databasePath())).toEqual(before);
	});
});

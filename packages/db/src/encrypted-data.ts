import { Database as Sqlite } from "bun:sqlite";
import { existsSync } from "node:fs";
import { SealedSetting } from "./sealed-setting.ts";

function isSealed(text: string): boolean {
	try {
		return SealedSetting.safeParse(JSON.parse(text)).success;
	} catch {
		return false;
	}
}

/**
 * Whether the database at `databasePath` holds anything a lost key would leave unreadable: a grant,
 * or a sealed instance setting. Reads through a read-only connection, before the open step copies
 * or migrates the file. A missing file or table holds nothing.
 */
export function holdsEncryptedData(databasePath: string): boolean {
	if (!existsSync(databasePath)) return false;
	const sqlite = new Sqlite(databasePath, { readonly: true });
	try {
		const tables = new Set(
			sqlite
				.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table'")
				.all()
				.map((row) => row.name),
		);
		if (tables.has("credentials") && sqlite.query("SELECT 1 FROM credentials LIMIT 1").get()) {
			return true;
		}
		if (!tables.has("instance_settings")) return false;
		return sqlite
			.query<{ value: string }, []>("SELECT value FROM instance_settings")
			.all()
			.some((row) => isSealed(row.value));
	} finally {
		sqlite.close(true);
	}
}

import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** The UI and migrations a build embedded, to be unpacked into real folders (ADR-0044 §4). */
export interface AppFiles {
	/** A hash of every file's path and contents, made at build time. */
	hash: string;
	/** Each file's path under the unpacked folder (`web/…` or `migrations/…`), and its embedded path. */
	files: readonly (readonly [path: string, embedded: string])[];
}

/** Written last, so a folder without it is a partial unpack. */
const COMPLETE = ".complete";

/**
 * Unpacks the app's files into `<data folder>/app/<hash>/`, unless an earlier start already did,
 * and removes every other build's folder there. The data folder, not the temporary one, because an
 * OS may clean that under a running app.
 */
export async function unpackAppFiles(
	dataFolder: string,
	app: AppFiles,
): Promise<{ web: string; migrations: string }> {
	const appFolder = join(dataFolder, "app");
	const folder = join(appFolder, app.hash);
	if (!existsSync(join(folder, COMPLETE))) {
		rmSync(folder, { recursive: true, force: true });
		for (const [path, embedded] of app.files) {
			const file = join(folder, path);
			mkdirSync(dirname(file), { recursive: true });
			await Bun.write(file, Bun.file(embedded));
		}
		writeFileSync(join(folder, COMPLETE), "");
	}
	for (const other of readdirSync(appFolder)) {
		if (other !== app.hash) rmSync(join(appFolder, other), { recursive: true, force: true });
	}
	return { web: join(folder, "web"), migrations: join(folder, "migrations") };
}

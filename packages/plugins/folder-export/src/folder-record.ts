import fs from "node:fs/promises";
import { basename, join } from "node:path";
import { writeAtomically } from "@ultrasonics/plugin-local-playlists/m3u";
import { z } from "zod";

/** The hidden file in each playlist folder naming the files this output put there. */
export const RECORD_FILE = ".ultrasonics-folder-export.json";

/** A bare name in the folder: the output only ever removes what its record names. */
const fileName = z
	.string()
	.refine((name) => name === basename(name) && name !== "." && name !== "..", "Expected a name");

/** A copied file: the path it was copied from, and that file's size and mtime when it was. */
const copied = z.object({ source: z.string(), size: z.number(), mtimeMs: z.number() });
export type Copied = z.infer<typeof copied>;

/** Spec #344, "The export's layout". `null` marks a file the output is about to write. */
export const FolderRecord = z.object({
	version: z.literal(1),
	appletId: z.string(),
	playlist: z.object({ name: z.string(), id: z.record(z.string(), z.string()) }),
	playlistFile: fileName,
	files: z.record(fileName, copied.nullable()),
});
export type FolderRecord = z.infer<typeof FolderRecord>;

/** The folder's record, or `undefined` when it has none that parses. */
export async function readRecord(folder: string): Promise<FolderRecord | undefined> {
	try {
		const parsed = FolderRecord.safeParse(
			JSON.parse(await fs.readFile(join(folder, RECORD_FILE), "utf8")),
		);
		return parsed.success ? parsed.data : undefined;
	} catch {
		return undefined;
	}
}

export async function writeRecord(folder: string, record: FolderRecord): Promise<void> {
	await writeAtomically(
		folder,
		join(folder, RECORD_FILE),
		`${JSON.stringify(record, null, "\t")}\n`,
	);
}

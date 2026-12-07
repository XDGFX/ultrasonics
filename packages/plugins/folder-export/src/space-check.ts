// The default export, so a test can stub `statfs`.
import fs from "node:fs/promises";
import type { Log } from "@ultrasonics/plugin-sdk";
import { byteSize } from "./byte-size.ts";
import { codeOf } from "./file-error.ts";

/** The bytes free in the export folder, or `undefined` when `statfs` can't say. */
export async function freeSpace(dir: string, log: Log): Promise<number | undefined> {
	try {
		const { bavail, bsize } = await fs.statfs(dir);
		return bavail * bsize;
	} catch (error) {
		log.debug(
			`Couldn't read the free space in the export folder (${codeOf(error)}), so it isn't checked before copying.`,
		);
		return undefined;
	}
}

/**
 * Why this run can't copy what it `needs`, or `undefined` when `available` holds it or is unknown
 * (spec #344, "Checking the space first").
 */
export function shortOfSpace(needs: number, available: number | undefined): string | undefined {
	if (available === undefined || needs <= available) return undefined;
	return `The export folder needs ${byteSize(needs)} free for this run and has ${byteSize(available)}.`;
}

import { existsSync } from "node:fs";
import { join } from "node:path";
import { DATABASE_FILE, V1_DATABASE_FILE } from "./configuration.ts";

/**
 * What a refused boot opens with on a v1 volume. A v1 compose file sets neither required setting
 * and restarts the container in a loop, so the log is the only place its owner will look.
 */
export const V1_UPGRADE_NOTICE = `This looks like an upgrade from ultrasonics 1. Version 2 needs two settings that version 1 did not
have, ENCRYPTION_KEY and AUTH_SOURCE, and starts once everything listed below is fixed. Nothing has
been imported, and the version 1 database has not been changed. The steps are at:
  https://xdgfx.github.io/ultrasonics/v1/upgrading
To stay on version 1, use the image tag :1 instead.`;

/** Whether `dataDir` holds v1's database and no v2 one yet: v1's volume, on v2's first start. */
export function isUpgradeFromV1(dataDir: string): boolean {
	return existsSync(join(dataDir, V1_DATABASE_FILE)) && !existsSync(join(dataDir, DATABASE_FILE));
}

import type { UpdateInstallResult, UpdateProgress } from "./api.ts";

/** A release the update check found, by the tag its files are published under. */
export interface InstallableRelease {
	version: string;
	tag: string;
}

/**
 * What a build that can replace itself gives boot (ADR-0047): only the desktop app has one. `install`
 * resolves once the new release is in place, or with why nothing changed; the restart follows after
 * the answer has been sent.
 */
export interface SelfUpdater {
	install(release: InstallableRelease): Promise<UpdateInstallResult>;
	/** How far the running install's download has got, or `null` when none is running. */
	progress(): UpdateProgress;
}

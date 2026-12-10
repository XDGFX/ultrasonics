// The update check: the one request this server makes that nobody asked it to (ADR-0038). What it
// sends is the request below and nothing else, so nothing here may describe the install.
import { z } from "zod";
import { ReleaseVersion, type UpdateNotice } from "./api.ts";
import type { AuthSource } from "./configuration.ts";
import type { Logger } from "./logger.ts";
import type { OperatorSettings, UpdateCheckRecord } from "./operator-settings.ts";
import type { InstallableRelease } from "./self-updater.ts";
import { DEV_VERSION } from "./version.ts";

/** GitHub's public release list for this repository: anonymous, and the first page only. */
export const RELEASES_URL = "https://api.github.com/repos/XDGFX/ultrasonics/releases?per_page=30";

/** Every header the check sets. The user agent is a constant, which GitHub requires. */
const REQUEST_HEADERS = {
	Accept: "application/vnd.github+json",
	"X-GitHub-Api-Version": "2022-11-28",
	"User-Agent": "ultrasonics-update-check",
};

export const REQUEST_TIMEOUT_MS = 10_000;

/** Built from a tag that parsed as a version, so no URL from GitHub's answer reaches the UI. */
const releaseNotesUrl = (tag: string) =>
	`https://github.com/XDGFX/ultrasonics/releases/tag/${encodeURIComponent(tag)}`;

/**
 * How long a release must have been published before it is offered: publishing the GitHub Release
 * is what starts the build of its image, so until then there is nothing to pull.
 */
export const SETTLING_MS = 3_600_000;

/** When attempts happen, in milliseconds; a parameter so a test need not wait a day. */
export interface UpdateCheckDelays {
	/** The first attempt after boot, when one is due, is between these two. */
	firstMinMs: number;
	firstMaxMs: number;
	/** Each later attempt is this long after the one before, plus up to `jitterMs`. */
	intervalMs: number;
	jitterMs: number;
}

/** At most one request a day, spread so installs restarted together do not ask together. */
export const UPDATE_CHECK_DELAYS: UpdateCheckDelays = {
	firstMinMs: 60_000,
	firstMaxMs: 600_000,
	intervalMs: 86_400_000,
	jitterMs: 3_600_000,
};

/** Whether an install with this session source is self-hosted, the only kind that checks. */
export function isSelfHosted(authSource: AuthSource): boolean {
	switch (authSource) {
		case "bootstrapped":
		case "proxy":
			return true;
		// The hosted tier's source (ADR-0015 §2): its users do not run the install.
		case "oauth":
			return false;
	}
}

/** Whether an install checks, or why it does not. */
export type UpdateCheckState = "on" | "off-by-setting" | "hosted" | "no-version";

export function updateCheckState(install: {
	/** `UPDATE_CHECK`. */
	updateCheck: boolean;
	authSource: AuthSource;
	version: string;
}): UpdateCheckState {
	if (!install.updateCheck) return "off-by-setting";
	if (!isSelfHosted(install.authSource)) return "hosted";
	// By name: as SemVer the unstamped version is a pre-release older than every release, so
	// ordering would offer it all of them.
	if (install.version === DEV_VERSION) return "no-version";
	return "on";
}

/** What boot logs about the check, so an operator reads what it contacts before it runs. */
export const UPDATE_CHECK_LINES = {
	on: "Update check is on: about once a day this install asks api.github.com for the list of ultrasonics releases, and sends nothing about itself. UPDATE_CHECK=off turns it off.",
	"off-by-setting": "Update check is off (UPDATE_CHECK=off).",
	"no-version": "Update check is off: this build carries no release version.",
} as const satisfies Partial<Record<UpdateCheckState, string>>;

/** The record, unless another running version made it: an upgrade or downgrade starts clean. */
const ownRecord = (record: UpdateCheckRecord | undefined, running: string) =>
	record?.runningVersion === running ? record : undefined;

/**
 * How long from `now` until the next attempt. One is due when the running version has no record
 * of its own, its last attempt was an interval or more ago, or the recorded time is in the future.
 */
export function nextAttemptDelay(
	record: UpdateCheckRecord | undefined,
	running: string,
	now: number,
	random: () => number,
	delays: UpdateCheckDelays = UPDATE_CHECK_DELAYS,
): number {
	const last = ownRecord(record, running)?.attemptedAt;
	if (last === undefined || last > now || now - last >= delays.intervalMs) {
		return delays.firstMinMs + random() * (delays.firstMaxMs - delays.firstMinMs);
	}
	return last + delays.intervalMs + random() * delays.jitterMs - now;
}

/** The four fields read from each entry of GitHub's answer; Zod drops every other one. */
const GitHubRelease = z.object({
	tag_name: z.string(),
	prerelease: z.boolean(),
	draft: z.boolean(),
	published_at: z.string().nullable(),
});
export const GitHubReleases = z.array(GitHubRelease);
export type GitHubRelease = z.infer<typeof GitHubRelease>;

/** A release this install could move to, as the record keeps it. */
export type OfferedRelease = NonNullable<UpdateCheckRecord["latest"]>;

/** Whether a version has a pre-release part, which makes it a beta. */
const isPreRelease = (version: string) => (version.split("+")[0] ?? version).includes("-");

const isNewer = (version: string, than: string) => Bun.semver.order(version, than) > 0;

/**
 * The highest release newer than `running` that its channel is offered: any for a beta install,
 * stable ones only for a stable install. Drafts, tags that are not versions and releases still
 * settling are skipped.
 */
export function offeredRelease(
	running: string,
	releases: GitHubRelease[],
	now: number,
): OfferedRelease | undefined {
	const stableOnly = !isPreRelease(running);
	let best: OfferedRelease | undefined;
	for (const release of releases) {
		if (release.draft) continue;
		const version = ReleaseVersion.safeParse(release.tag_name).data;
		if (version === undefined || !isNewer(version, running)) continue;
		// Either signal alone makes it a beta: Cal can hold a release back by hand.
		if (stableOnly && (release.prerelease || isPreRelease(version))) continue;
		const published = release.published_at === null ? Number.NaN : Date.parse(release.published_at);
		if (now - published < SETTLING_MS) continue;
		if (best && !isNewer(version, best.version)) continue;
		best = {
			version,
			tag: release.tag_name,
			publishedAt: Number.isNaN(published) ? null : published,
		};
	}
	return best;
}

/**
 * The notice `GET /api/instance` reports: the release the running version's own record names,
 * unless it, or a newer one, was dismissed.
 */
export function updateNotice(
	record: UpdateCheckRecord | undefined,
	dismissed: string | undefined,
	running: string,
): UpdateNotice | null {
	const latest = ownRecord(record, running)?.latest;
	if (!latest || !isNewer(latest.version, running)) return null;
	if (!replacesDismissal(latest.version, dismissed)) return null;
	return {
		version: latest.version,
		url: releaseNotesUrl(latest.tag),
		publishedAt: latest.publishedAt,
	};
}

/**
 * The release an install may update to: the one its own record names, if it is still newer. A
 * dismissal hides the notice but doesn't stop the user asking for it.
 */
export function installableRelease(
	record: UpdateCheckRecord | undefined,
	running: string,
): InstallableRelease | undefined {
	const latest = ownRecord(record, running)?.latest;
	return latest && isNewer(latest.version, running)
		? { version: latest.version, tag: latest.tag }
		: undefined;
}

/** Whether `version` is past the dismissed one, so its notice shows and a dismissal of it is kept. */
export const replacesDismissal = (version: string, dismissed: string | undefined) =>
	dismissed === undefined || isNewer(version, dismissed);

/** Where and when the check asks; the real release list, clock and delays when absent. */
export interface UpdateCheckOptions {
	releasesUrl?: string;
	/** Epoch milliseconds. */
	now?: () => number;
	/** In `[0, 1)`, as `Math.random`. */
	random?: () => number;
	timeoutMs?: number;
	delays?: UpdateCheckDelays;
}

export interface UpdateChecker {
	/** One attempt, now. Never rejects: a failure is one debug line and the last result is kept. */
	check(): Promise<void>;
	/** Sets the timer for the first attempt, and each attempt sets it for the next. */
	start(): void;
	/** Stops for good: clears the timer and aborts a request in flight. */
	stop(): Promise<void>;
}

/**
 * The checker for an install running `running`, which must be a release version. It has its own
 * timer, so a slow answer never delays the scheduler or a request.
 */
export function createUpdateChecker(
	deps: { running: string; operator: OperatorSettings; logger: Logger } & UpdateCheckOptions,
): UpdateChecker {
	const { running, operator, logger } = deps;
	const releasesUrl = deps.releasesUrl ?? RELEASES_URL;
	const now = deps.now ?? Date.now;
	const random = deps.random ?? Math.random;
	const timeoutMs = deps.timeoutMs ?? REQUEST_TIMEOUT_MS;
	const delays = deps.delays ?? UPDATE_CHECK_DELAYS;
	const stopping = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	let inFlight: Promise<void> | undefined;

	async function attempt(at: number): Promise<void> {
		const known = ownRecord(await operator.updateCheckRecord(), running)?.latest ?? null;
		// Stored before asking, so a container restarting in a loop asks once a day.
		await operator.recordUpdateCheck({ runningVersion: running, attemptedAt: at, latest: known });
		const response = await fetch(releasesUrl, {
			headers: REQUEST_HEADERS,
			signal: AbortSignal.any([stopping.signal, AbortSignal.timeout(timeoutMs)]),
		});
		if (response.status !== 200) {
			await response.body?.cancel();
			throw new Error(`GitHub answered ${response.status}`);
		}
		const releases = GitHubReleases.safeParse(await response.json());
		if (!releases.success) throw new Error("GitHub's answer was not a list of releases");
		const latest = offeredRelease(running, releases.data, at) ?? null;
		await operator.recordUpdateCheck({ runningVersion: running, attemptedAt: at, latest });
		if (latest && latest.version !== known?.version) {
			logger.info(
				`ultrasonics ${latest.version} is available (this install runs ${running}): ${releaseNotesUrl(latest.tag)}`,
			);
		}
	}

	function check(at = now()): Promise<void> {
		if (stopping.signal.aborted) return Promise.resolve();
		// One attempt at a time, so `stop` has one to wait for.
		inFlight ??= attempt(at)
			.catch((error: unknown) => {
				const cause = error instanceof Error ? error.message : String(error);
				logger.debug(`The update check learnt nothing, and tries again in a day: ${cause}`);
			})
			.finally(() => {
				inFlight = undefined;
			});
		return inFlight;
	}

	/** `last` is the record the delay is counted from: the stored one at boot, then each attempt. */
	function schedule(last: UpdateCheckRecord | undefined): void {
		if (stopping.signal.aborted) return;
		timer = setTimeout(
			async () => {
				const at = now();
				await check(at);
				// Not re-read from storage, so a failed write cannot bring the next attempt forward.
				schedule({ runningVersion: running, attemptedAt: at, latest: null });
			},
			nextAttemptDelay(last, running, now(), random, delays),
		);
	}

	return {
		check: () => check(),
		start() {
			void operator
				.updateCheckRecord()
				.catch(() => undefined)
				.then(schedule);
		},
		async stop() {
			stopping.abort();
			clearTimeout(timer);
			await inFlight;
		},
	};
}

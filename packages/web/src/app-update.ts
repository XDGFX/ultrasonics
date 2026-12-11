import { ref } from "vue";
import type { ApiClient, UpdateProgress } from "./api-client.ts";

/** The line a Docker install updates with (ADR-0047 §4). */
export const DOCKER_PULL = "docker compose pull && docker compose up -d";

/** How often the page asks whether the restarted app is back, and for how long. */
export const RESTART_POLL_MS = 1_000;
export const RESTART_GIVE_UP_MS = 120_000;

/** How often an open page reads the instance again, for a release found while it was open. */
export const INSTANCE_REFRESH_MS = 15 * 60_000;

/** Kept apart so a test can see the reload without the page leaving. */
export const page = { reload: () => window.location.reload() };

/** How often the page asks how far the download has got, while it runs. */
export const PROGRESS_POLL_MS = 500;

export type UpdateState =
	| { kind: "idle" }
	/** `progress` is the download's, once the app has said; `null` before. */
	| { kind: "installing"; progress: UpdateProgress }
	| { kind: "restarting" }
	| { kind: "failed"; message: string }
	| { kind: "slow" };

/**
 * Update and restart, as the notice drives it: ask the app to install, then wait for the server to
 * answer with a different version, and reload onto it.
 */
export function useAppUpdate(api: ApiClient, sleep = wait) {
	const state = ref<UpdateState>({ kind: "idle" });

	async function install(version: string, running: string) {
		state.value = { kind: "installing", progress: null };
		let result: Awaited<ReturnType<ApiClient["installUpdate"]>>;
		let answered = false;
		const asking = api.installUpdate(version).finally(() => {
			answered = true;
		});
		void followProgress(() => answered);
		try {
			result = await asking;
		} catch {
			state.value = {
				kind: "failed",
				message: "the app didn't answer. try again, or download it from the release notes.",
			};
			return;
		}
		if (!result.ok) {
			state.value = { kind: "failed", message: result.message };
			return;
		}
		state.value = { kind: "restarting" };
		for (let waited = 0; waited < RESTART_GIVE_UP_MS; waited += RESTART_POLL_MS) {
			try {
				if ((await api.instance()).version !== running) return page.reload();
			} catch {
				// Down while it restarts.
			}
			await sleep(RESTART_POLL_MS);
		}
		state.value = { kind: "slow" };
	}

	/** Reads the download's progress into the state until the install answers. */
	async function followProgress(answered: () => boolean) {
		while (!answered()) {
			try {
				const progress = await api.updateProgress();
				if (!answered() && state.value.kind === "installing") {
					state.value = { kind: "installing", progress };
				}
			} catch {
				// A missed reading: the next one, or the answer, follows.
			}
			await sleep(PROGRESS_POLL_MS);
		}
	}

	return { state, install };
}

/** The bar's fill, 0 to 1, or `undefined` when the size isn't known. */
export function downloaded(progress: UpdateProgress): number | undefined {
	if (!progress?.total) return undefined;
	return Math.min(progress.received / progress.total, 1);
}

/** "12.3 of 31.2 MB", or "12.3 MB" when the size isn't known. */
export function downloadedLabel(progress: UpdateProgress): string {
	if (!progress) return "";
	const mb = (bytes: number) => (bytes / 1_000_000).toFixed(1);
	return progress.total
		? `${mb(progress.received)} of ${mb(progress.total)} MB`
		: `${mb(progress.received)} MB`;
}

function wait(ms: number): Promise<void> {
	return new Promise((done) => setTimeout(done, ms));
}

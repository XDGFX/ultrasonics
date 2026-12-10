import { ref } from "vue";
import type { ApiClient } from "./api-client.ts";

/** The line a Docker install updates with (ADR-0047 §4). */
export const DOCKER_PULL = "docker compose pull && docker compose up -d";

/** How often the page asks whether the restarted app is back, and for how long. */
export const RESTART_POLL_MS = 1_000;
export const RESTART_GIVE_UP_MS = 120_000;

/** How often an open page reads the instance again, for a release found while it was open. */
export const INSTANCE_REFRESH_MS = 15 * 60_000;

/** Kept apart so a test can see the reload without the page leaving. */
export const page = { reload: () => window.location.reload() };

export type UpdateState =
	| { kind: "idle" }
	| { kind: "installing" }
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
		state.value = { kind: "installing" };
		let result: Awaited<ReturnType<ApiClient["installUpdate"]>>;
		try {
			result = await api.installUpdate(version);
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

	return { state, install };
}

function wait(ms: number): Promise<void> {
	return new Promise((done) => setTimeout(done, ms));
}

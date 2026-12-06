import type { AppletDefinition, RunTrigger, Slot } from "@ultrasonics/db";
import {
	type AuthFailure,
	type AuthProvider,
	type Component,
	isAuthFailure,
	issuesOf,
	type LogLevel,
	OutputResult,
	outputResultIssues,
	type Plugin,
	type PluginRegistry,
	type RunPayload,
	type SongDict,
	type ValidationIssue,
	validateSongDict,
} from "@ultrasonics/plugin-sdk";
import {
	describeError,
	InProcessExecutor,
	type PluginExecutor,
	type RegistryEntry,
} from "./plugin-executor.ts";
import type {
	FinishedRunStatus,
	ResultPlaylist,
	RunEvent,
	RunEvents,
	StageCounts,
	StageError,
	StageSlot,
} from "./run-event.ts";

/**
 * A run's wall-clock budget (ADR-0010 #7). The `WorkerExecutor` stops a plugin at it; under the
 * in-process executor it is only reported after the fact.
 */
export const RUN_DEADLINE_MS = 60 * 60 * 1000;

/** Rejection events emitted per stage; the stage's `rejected` count carries the rest. */
export const REJECTIONS_EMITTED_PER_STAGE = 50;

/** What the server hands the runner, already bound to one account (ADR-0007). */
export interface RunCapabilities {
	auth: AuthProvider;
	/** The plugin's raw persistent settings, or `undefined` when none are saved. */
	persistentSettings(plugin: string): Promise<unknown>;
	configDir(plugin: string): string;
}

export interface RunAppletOptions {
	runId: string;
	applet: { id: string; name: string; definition: AppletDefinition };
	trigger: RunTrigger;
	registry: PluginRegistry;
	executor?: PluginExecutor;
	capabilities: RunCapabilities;
	events: RunEvents;
	/** The clock, in epoch milliseconds. */
	now?: () => number;
	/** The id of the failed run this one retries, which the opening log names. */
	retryOf?: string;
	/**
	 * Asked at most once, just before `end`, and only of a run worth retrying: it ended `failed`, a
	 * stage threw or an output reported a playlist `failed`, and no stage failed for any other reason
	 * (ADR-0037 §2). Answers the milliseconds until the caller will retry, or `undefined` when it
	 * will not.
	 */
	retryAfter?: () => number | undefined;
}

/** What `runApplet` resolves to; `interrupted` is set by boot, never here. */
export type RunOutcome = Exclude<FinishedRunStatus, "interrupted">;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type Unstamped = DistributiveOmit<RunEvent, "seq" | "at">;

/** Where a stage sits in the applet, as its run events name it. */
type Stage = StageSlot;

interface PreparedStage extends Stage {
	/** What the executor is handed; `loaded` is the host's own copy, for schemas, `mode` and `auth`. */
	entry: RegistryEntry;
	loaded: Plugin;
	persistent: Record<string, unknown>;
	instance: Record<string, unknown>;
}

/** One run in progress: its options and the stamped event stream every step writes to. */
interface Run {
	options: RunAppletOptions;
	executor: PluginExecutor;
	deadlineMs: number;
	emit(event: Unstamped): void;
	log(level: LogLevel, text: string, source?: string): void;
	finishStage(stage: Stage, counts: StageCounts, error?: StageError): void;
	/** Plugins already warned about stripped keys: one warning per plugin per run (ADR-0021 §2). */
	warnedStripped: Set<string>;
	/** Set once a stage times out, which already reports the deadline. */
	timedOut: boolean;
}

const components = ["inputs", "modifiers", "outputs"] as const satisfies Component[];

const NOTHING_COUNTED: StageCounts = { songs: 0, playlists: 0, rejected: 0 };

function where({ component, index, plugin }: Stage): Stage {
	return { component, index, plugin };
}

function describeIssues(issues: ValidationIssue[]): string {
	return issues
		.map(({ path, message }) => (path.length ? `${path.join(".")}: ${message}` : message))
		.join("; ");
}

function countSongs(songs: SongDict): number {
	return songs.playlists.reduce((total, playlist) => total + playlist.songs.length, 0);
}

/**
 * Loads one slot's plugin and parses its settings, before any handler runs. Resolves to a stage
 * error, or to `undefined` when the host failed and the failure is already logged.
 */
async function prepare(
	run: Run,
	component: Component,
	slot: Slot,
	index: number,
): Promise<PreparedStage | StageError | undefined> {
	const { registry, capabilities } = run.options;
	const entry = Object.hasOwn(registry, slot.plugin) ? registry[slot.plugin] : undefined;
	if (!entry) {
		return { code: "unknown-plugin", message: `No plugin is registered as "${slot.plugin}"` };
	}
	let loaded: Plugin | undefined;
	try {
		loaded = (await entry.load()).default;
	} catch (error) {
		return { code: "threw", message: `"${slot.plugin}" failed to load: ${describeError(error)}` };
	}
	if (!loaded) {
		return { code: "contract", message: `"${slot.plugin}" has no default export` };
	}
	const schema = loaded.instanceSettings[component];
	if (!loaded.run[component] || !schema) {
		return {
			code: "missing-component",
			message: `"${slot.plugin}" does not implement ${component}`,
		};
	}
	let raw: unknown;
	try {
		raw = await capabilities.persistentSettings(slot.plugin);
	} catch (error) {
		// The host failed, not the plugin, so no stage error code fits; the log carries it.
		run.log("error", `Could not read the settings of "${slot.plugin}": ${describeError(error)}`);
		return undefined;
	}
	const persistent = loaded.persistentSettings?.safeParse(raw ?? {}) ?? {
		success: true as const,
		data: {},
	};
	const instance = schema.safeParse(slot.settings ?? {});
	const issues = [
		...(persistent.success ? [] : issuesOf(persistent.error, ["persistent"])),
		...(instance.success ? [] : issuesOf(instance.error, ["instance"])),
	];
	if (!persistent.success || !instance.success) {
		return { code: "settings-invalid", message: `Invalid settings: ${describeIssues(issues)}` };
	}
	return {
		component,
		index,
		plugin: slot.plugin,
		entry,
		loaded,
		persistent: persistent.data as Record<string, unknown>,
		instance: instance.data as Record<string, unknown>,
	};
}

/** The failure's own words: the thrown value is a plain object, which `String()` cannot read. */
function describeAuthFailure({ service, message }: AuthFailure): string {
	return message || `Reconnect ${service}`;
}

/** Calls one handler, keeping any `AuthFailure` host-side so a wrapped throw still carries it. */
async function execute(
	run: Run,
	stage: PreparedStage,
	songs: SongDict | undefined,
): Promise<{ ok: true; value: unknown } | { ok: false; error: StageError }> {
	const { applet, capabilities, runId } = run.options;
	run.emit({ type: "stage", ...where(stage), state: "started" });
	let authFailure: AuthFailure | undefined;
	const { auth } = stage.loaded;
	const fields = {
		appletId: applet.id,
		runId,
		deadlineMs: run.deadlineMs,
		configDir: capabilities.configDir(stage.plugin),
		persistent: stage.persistent,
		instance: stage.instance,
	};
	const payload: RunPayload =
		stage.component === "inputs" || !songs
			? { ...fields, component: "inputs" }
			: { ...fields, component: stage.component, songs };
	const result = await run.executor.run(stage.entry, payload, {
		credentials: async () => {
			if (!auth) throw new Error(`"${stage.plugin}" declares no service auth`);
			try {
				return await capabilities.auth.resolve(auth);
			} catch (error) {
				if (isAuthFailure(error)) authFailure = error;
				throw error;
			}
		},
		log: (entry) => run.log(entry.level, entry.message, stage.plugin),
	});
	if (result.ok) return result;
	if (result.timedOut) {
		run.timedOut = true;
		const message = `Stopped at the run's ${RUN_DEADLINE_MS / 60_000}-minute deadline`;
		return { ok: false, error: { code: "timed-out", message } };
	}
	return {
		ok: false,
		error: authFailure
			? { code: authFailure.code, message: describeAuthFailure(authFailure), auth: authFailure }
			: { code: "threw", message: result.message },
	};
}

/** Runs an input or modifier and validates what it returned (ADR-0021). */
async function runSongStage(
	run: Run,
	stage: PreparedStage,
	songs: SongDict | undefined,
): Promise<{ songs: SongDict; rejected: number } | undefined> {
	const result = await execute(run, stage, songs);
	if (!result.ok) {
		run.finishStage(stage, NOTHING_COUNTED, result.error);
		return undefined;
	}
	const validation = validateSongDict(result.value);
	if (!validation.ok) {
		const message = `Not a song dict: ${describeIssues(validation.issues)}`;
		run.finishStage(stage, NOTHING_COUNTED, { code: "contract", message });
		return undefined;
	}
	for (const rejection of validation.rejections.slice(0, REJECTIONS_EMITTED_PER_STAGE)) {
		run.emit({ type: "rejection", ...where(stage), ...rejection });
	}
	if (validation.strippedKeys.length && !run.warnedStripped.has(stage.plugin)) {
		run.warnedStripped.add(stage.plugin);
		const keys = [...new Set(validation.strippedKeys.map((path) => String(path.at(-1))))];
		run.log("warn", `Stripped unknown keys from "${stage.plugin}": ${keys.join(", ")}`);
	}
	const rejected = validation.rejections.length;
	const clean = validation.songDict;
	run.finishStage(stage, {
		songs: countSongs(clean),
		playlists: clean.playlists.length,
		rejected,
	});
	return { songs: clean, rejected };
}

/** Runs one output on its own copy, then checks its result for shape and completeness. */
async function runOutput(
	run: Run,
	stage: PreparedStage,
	songs: SongDict,
): Promise<{ ok: true; playlists: ResultPlaylist[] } | { ok: false; error: StageError }> {
	const result = await execute(run, stage, structuredClone(songs));
	if (!result.ok) return result;
	const issues = outputResultIssues(result.value, songs);
	if (issues.length) {
		const underResult = issues.map((issue) => ({ ...issue, path: ["result", ...issue.path] }));
		const message = `Invalid output result: ${describeIssues(underResult)}`;
		return { ok: false, error: { code: "contract", message } };
	}
	const parsed = OutputResult.parse(result.value);
	const playlists = parsed.playlists.map((entry): ResultPlaylist => {
		// `outputResultIssues` has checked every position, so the fallbacks are never reached.
		const playlist = songs.playlists[entry.playlist];
		const given = playlist?.songs ?? [];
		const named = { playlistName: playlist?.name ?? "", supplied: given.length };
		if (entry.status !== "written") return { ...entry, ...named };
		const unmatchedSongs = entry.unmatched.flatMap((position) => {
			const song = given[position];
			return song ? [structuredClone(song)] : [];
		});
		return { ...entry, ...named, unmatchedSongs };
	});
	return { ok: true, playlists };
}

/**
 * Runs an applet's chain once: inputs, then modifiers, then outputs, one at a time. It emits run
 * events as it goes and resolves to how the run ended (ADR-0020 §5, amended by ADR-0021 §6).
 */
export async function runApplet(options: RunAppletOptions): Promise<RunOutcome> {
	const { applet } = options;
	const now = options.now ?? Date.now;
	const deadlineMs = now() + RUN_DEADLINE_MS;

	let seq = 0;
	const emit = (event: Unstamped) =>
		options.events.emit({ ...event, seq: ++seq, at: now() } as RunEvent);
	const log = (level: LogLevel, text: string, source = "runner") =>
		emit({ type: "log", level, source, text });
	/** What went wrong, for the retry rule: a failure that may pass, and one that will not. */
	const faults = { passing: false, lasting: false };
	const run: Run = {
		options,
		executor: options.executor ?? new InProcessExecutor(),
		deadlineMs,
		emit,
		log,
		finishStage: (stage, counts, error) => {
			// Only `threw` can mean the network blinked; every other code needs a person, or as long again.
			if (error?.code === "threw") faults.passing = true;
			else if (error) faults.lasting = true;
			emit({
				type: "stage",
				...where(stage),
				state: "finished",
				...counts,
				...(error ? { error } : {}),
			});
		},
		warnedStripped: new Set(),
		timedOut: false,
	};
	const end = (status: RunOutcome): RunOutcome => {
		// After the fact, for an executor that does not enforce the deadline.
		if (!run.timedOut && now() > deadlineMs)
			log("warn", `The run went past its ${RUN_DEADLINE_MS / 60_000}-minute deadline`);
		if (status === "failed" && faults.passing && !faults.lasting) {
			const delayMs = options.retryAfter?.();
			if (delayMs !== undefined) {
				const minutes = Math.round(delayMs / 60_000);
				log(
					"info",
					`Nothing was written and the failure may pass, so the applet will be retried once in ${minutes} minutes`,
				);
			}
		}
		emit({ type: "end", status });
		return status;
	};

	log("info", `Applet ${applet.id} "${applet.name}"`);
	log("info", `Triggered by ${options.trigger}`);
	if (options.retryOf) log("info", `Retry of run ${options.retryOf}`);
	for (const component of components) {
		const plugins = applet.definition[component].map((slot) => slot.plugin);
		log("info", `${component}: ${plugins.length ? plugins.join(", ") : "none"}`);
	}

	// Preparation: every slot is loaded and its settings parsed before any plugin code runs.
	const prepared: Record<Component, PreparedStage[]> = { inputs: [], modifiers: [], outputs: [] };
	let preparedAll = true;
	for (const component of components) {
		for (const [index, slot] of applet.definition[component].entries()) {
			const stage = await prepare(run, component, slot, index);
			if (!stage) preparedAll = false;
			else if ("code" in stage) {
				preparedAll = false;
				run.finishStage({ component, index, plugin: slot.plugin }, NOTHING_COUNTED, stage);
			} else prepared[component].push(stage);
		}
	}
	if (!preparedAll) return end("failed");

	let rejected = 0;
	const merged: SongDict = { version: 1, playlists: [] };
	for (const stage of prepared.inputs) {
		const outcome = await runSongStage(run, stage, undefined);
		if (!outcome) return end("failed");
		merged.playlists.push(...outcome.songs.playlists);
		rejected += outcome.rejected;
	}
	let songs = merged;
	for (const stage of prepared.modifiers) {
		const outcome = await runSongStage(run, stage, songs);
		if (!outcome) return end("failed");
		songs = outcome.songs;
		rejected += outcome.rejected;
	}

	let written = false;
	let problem = rejected > 0;
	const received: StageCounts = {
		songs: countSongs(songs),
		playlists: songs.playlists.length,
		rejected: 0,
	};
	for (const stage of prepared.outputs) {
		if (songs.playlists.length > 1 && !stage.loaded.mode.includes("playlists")) {
			log(
				"warn",
				`"${stage.plugin}" works on songs, but was given ${songs.playlists.length} playlists`,
			);
		}
		const outcome = await runOutput(run, stage, songs);
		const result = { type: "result" as const, index: stage.index, plugin: stage.plugin };
		// The result comes first, so the checkpoint the stage's finish may take holds it (ADR-0026 §4).
		if (!outcome.ok) {
			problem = true;
			emit({ ...result, outcome: { ok: false, error: outcome.error } });
			run.finishStage(stage, received, outcome.error);
			continue;
		}
		written ||= outcome.playlists.some((entry) => entry.status === "written");
		// A refused write, which ADR-0020 §3 has an output report rather than throw.
		const refused = outcome.playlists.some((entry) => entry.status === "failed");
		problem ||= refused;
		faults.passing ||= refused;
		emit({ ...result, outcome: { ok: true, playlists: outcome.playlists } });
		run.finishStage(stage, received);
	}

	return end(!problem ? "succeeded" : written ? "partial" : "failed");
}

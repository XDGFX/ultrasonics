<script setup lang="ts">
import type { Component, JSONSchema, ValidationIssue } from "@ultrasonics/plugin-sdk";
import { computed, onMounted, reactive, ref, shallowRef, toRaw } from "vue";
import { useRoute, useRouter } from "vue-router";
import { type AppletDefinition, type PluginInfo, type Schedule, type ServiceStatus, useApi } from "./api-client.ts";
import AppShell from "./AppShell.vue";
import {
	type BuilderDraft,
	GUIDED_STEPS,
	type GuidedStep,
	parkDraft,
	takeDraft,
	type When,
} from "./builder-draft.ts";
import CopyValue from "./CopyValue.vue";
import { defaultsOf, isEmptyForm } from "./form-model.ts";
import { queuedMessage, useRunNow } from "./run-now.ts";
import { browserTimeZone } from "./clock.ts";
import { newSchedule, scheduleForm, scheduleFormValue, scheduleOf } from "./schedule-form.ts";
import { type SentencePart, sentence } from "./sentence.ts";
import SettingsForm from "./SettingsForm.vue";
import { useUnsavedChanges } from "./unsaved-changes.ts";

interface Slot {
	plugin: string;
	settings: unknown;
}
type SlotStep = "input" | "modifier" | "output";

const api = useApi();
const router = useRouter();
const route = useRoute();
const { runNow, queued } = useRunNow();

const catalogue = ref<PluginInfo[]>([]);
const services = ref<ServiceStatus[]>([]);
const step = ref<GuidedStep | "saved">("input");
const slots = reactive<Record<SlotStep, Slot | null>>({ input: null, modifier: null, output: null });
const modifierDecided = ref(false);
const when = ref<When | null>(null);
const schedule = shallowRef<Schedule | null>(null);
const scheduleProblem = ref<ValidationIssue[] | null>(null);
/** Each form's starting value, kept apart from its slot so a form isn't refilled as it emits. */
const formValues = reactive<Record<SlotStep | "schedule", unknown>>({
	input: undefined,
	modifier: undefined,
	output: undefined,
	schedule: undefined,
});
const name = ref("");
const issues = ref<ValidationIssue[]>([]);
const savedId = ref<string>();
/** The hook URL, held only by the screen that generated it (ADR-0018 §5). */
const revealedUrl = ref<string | null>(null);
const moving = ref(false);

const column: Record<SlotStep, Component> = { input: "inputs", modifier: "modifiers", output: "outputs" };

const question: Record<GuidedStep, string> = {
	input: "where does the music come from?",
	modifier: "change anything on the way?",
	output: "where should it go?",
	when: "when should it run?",
	name: "call it something.",
};

const whenChoices: { value: When; label: string; detail: string }[] = [
	{ value: "manual", label: "when i press run", detail: "nothing automatic: run it from the applet list." },
	{ value: "schedule", label: "on a schedule", detail: "every day, every few hours, or every week." },
	{ value: "webhook", label: "when called", detail: "a secret url another app can call, made when you save." },
];

onMounted(async () => {
	[catalogue.value, services.value] = await Promise.all([api.plugins(), api.services.list()]);
	if (route.query.restore) restoreParked();
});

const pluginOf = (plugin: string | undefined) => catalogue.value.find((entry) => entry.name === plugin);
const offers = (at: SlotStep) => catalogue.value.filter((plugin) => plugin.components.includes(column[at]));

/** The service a plugin still needs connected, if any. */
function needsConnecting(plugin: string | undefined): string | undefined {
	const service = pluginOf(plugin)?.service;
	if (!service) return undefined;
	const status = services.value.find((entry) => entry.service === service);
	return status?.status.kind === "connected" ? undefined : service;
}

function schemaOf(at: SlotStep): JSONSchema | undefined {
	const schema = pluginOf(slots[at]?.plugin)?.instanceSettings[column[at]];
	return schema && !isEmptyForm(schema) ? schema : undefined;
}

function pick(at: SlotStep, plugin: PluginInfo) {
	const schema = plugin.instanceSettings[column[at]];
	const settings = schema ? defaultsOf(schema) : {};
	slots[at] = { plugin: plugin.name, settings };
	formValues[at] = structuredClone(settings);
	if (at === "modifier") modifierDecided.value = true;
	issues.value = [];
}

function skipModifier() {
	slots.modifier = null;
	modifierDecided.value = true;
	step.value = "output";
}

function chooseWhen(value: When) {
	when.value = value;
	if (value === "schedule" && !schedule.value) {
		schedule.value = newSchedule();
		formValues.schedule = scheduleFormValue(schedule.value);
	}
}

function editSchedule(value: Record<string, unknown>) {
	const result = scheduleOf(value);
	if (result.ok) schedule.value = result.value;
	scheduleProblem.value = result.ok ? null : result.issues;
}

const complete: Record<GuidedStep, () => boolean> = {
	input: () => slots.input !== null && !needsConnecting(slots.input.plugin),
	modifier: () => modifierDecided.value,
	output: () => slots.output !== null && !needsConnecting(slots.output.plugin),
	when: () => when.value !== null && (when.value !== "schedule" || scheduleProblem.value === null),
	name: () => true,
};
/** The furthest step that can be shown: the first not yet answered. */
const reachable = computed(() => {
	const index = GUIDED_STEPS.findIndex((at) => !complete[at]());
	return index === -1 ? GUIDED_STEPS.length - 1 : index;
});
const index = computed(() => (step.value === "saved" ? GUIDED_STEPS.length : GUIDED_STEPS.indexOf(step.value)));
const next = () => {
	step.value = GUIDED_STEPS[index.value + 1] ?? "name";
};
const back = () => {
	step.value = GUIDED_STEPS[Math.max(0, index.value - 1)] ?? "input";
};

const stored = (at: SlotStep) => {
	const slot = slots[at];
	return slot ? [{ plugin: slot.plugin, settings: structuredClone(toRaw(slot.settings)) }] : [];
};
const definition = (): AppletDefinition => ({
	inputs: stored("input"),
	modifiers: stored("modifier"),
	outputs: stored("output"),
});
const suggestedName = computed(() =>
	slots.input && slots.output ? `${slots.input.plugin} to ${slots.output.plugin}` : "new applet",
);

/** The builder's sentence, with "…" holding when's place until it is answered. */
const sentenceParts = computed<SentencePart[]>(() => {
	const parts = sentence(
		{
			definition: definition(),
			schedule: when.value === "schedule" ? schedule.value : null,
			hasWebhook: when.value === "webhook",
		},
		catalogue.value,
	);
	return when.value === null ? [...parts.slice(0, -1), { kind: "text", text: "…" }] : parts;
});

/** A save's issues for one step's form, with the path made relative to its settings. */
function issuesOf(at: SlotStep): ValidationIssue[] {
	return issues.value.flatMap((issue) => {
		const [head, , settings, ...rest] = issue.path;
		if (head !== column[at]) return [];
		return [{ ...issue, path: settings === "settings" ? rest : [] }];
	});
}
const nameIssues = computed(() => issues.value.filter((issue) => issue.path[0] === "name"));

function stepOf(issue: ValidationIssue): GuidedStep {
	const head = issue.path[0];
	const at = (Object.keys(column) as SlotStep[]).find((key) => column[key] === head);
	return at ?? "name";
}

const parked = (guided: boolean): BuilderDraft => ({
	service: "",
	name: name.value || suggestedName.value,
	enabled: true,
	definition: definition(),
	schedule: when.value === "schedule" ? schedule.value : null,
	pendingWebhook: when.value === "webhook",
	...(guided && step.value !== "saved"
		? { guided: { step: step.value, modifierDecided: modifierDecided.value, when: when.value } }
		: {}),
});

/** Parks the answers before the wizard opens; the wizard leads back to this step. */
function parkFor(service: string) {
	parkDraft({ ...parked(true), service });
	moving.value = true;
}

/** Carries the answers so far into the full builder. */
async function toBuilder() {
	parkDraft(parked(false));
	moving.value = true;
	await router.push({ name: "new-applet", query: { restore: "1" } });
}

function restoreParked() {
	const draft = takeDraft(undefined);
	if (draft?.guided) {
		const [input] = draft.definition.inputs;
		const [modifier] = draft.definition.modifiers;
		const [output] = draft.definition.outputs;
		const restored = { input, modifier, output };
		for (const at of ["input", "modifier", "output"] as const) {
			slots[at] = restored[at] ?? null;
			formValues[at] = structuredClone(restored[at]?.settings);
		}
		modifierDecided.value = draft.guided.modifierDecided;
		when.value = draft.guided.when;
		schedule.value = draft.schedule;
		if (draft.schedule) formValues.schedule = scheduleFormValue(draft.schedule);
		name.value = draft.name === suggestedName.value ? "" : draft.name;
		step.value = draft.guided.step;
	}
	void router.replace({ query: {} });
}

async function save() {
	const draft = { name: name.value.trim() || suggestedName.value, enabled: true, definition: definition() };
	const result = savedId.value ? await api.applets.update(savedId.value, draft) : await api.applets.create(draft);
	if (!result.ok) {
		issues.value = result.issues;
		const [first] = result.issues;
		if (first) step.value = stepOf(first);
		return;
	}
	issues.value = [];
	savedId.value = result.value.id;
	name.value = result.value.name;
	if (when.value === "schedule" && schedule.value) {
		const scheduled = await api.triggers.setSchedule(result.value.id, schedule.value);
		if (!scheduled.ok) {
			scheduleProblem.value = scheduled.issues;
			step.value = "when";
			return;
		}
	}
	if (when.value === "webhook" && !revealedUrl.value) {
		revealedUrl.value = (await api.triggers.generateWebhook(result.value.id)).url;
	}
	step.value = "saved";
}

const started = computed(() => slots.input !== null || slots.output !== null);
const leaving = useUnsavedChanges(computed(() => started.value && step.value !== "saved" && !moving.value));
</script>

<template>
	<AppShell :crumbs="[{ label: 'applets', to: { name: 'applets' } }, { label: 'your first applet' }]">
		<template #actions>
			<button v-if="step !== 'saved'" type="button" class="btn" data-to-builder @click="toBuilder">
				use the full builder
			</button>
		</template>

		<div class="guided">
			<p class="sentence">
				<span v-for="(part, at) in sentenceParts" :key="at" :class="part.kind">{{ part.text }}</span>
			</p>

			<ol class="tabs" aria-label="steps">
				<li
					v-for="(at, i) in GUIDED_STEPS"
					:key="at"
					:class="{ on: at === step, done: complete[at]() && i < reachable }"
					:data-step="at"
				>
					<button type="button" :disabled="step === 'saved' || i > reachable" @click="step = at">{{ at }}</button>
				</li>
			</ol>

			<section class="card" :data-card="step">
				<template v-if="step === 'saved'">
					<h2 class="accent">✓ {{ name }} saved.</h2>
					<template v-if="revealedUrl">
						<p>call this url to run it:</p>
						<CopyValue :value="revealedUrl" />
						<p class="warning" role="note" data-shown-once>⚠ it holds the token, and won't be shown again.</p>
					</template>
					<div class="actions">
						<button type="button" class="btn primary" data-run-now @click="savedId && runNow(savedId)">▶ run now</button>
						<RouterLink v-if="savedId" :to="{ name: 'builder', params: { id: savedId } }" class="btn" data-open-builder
							>open in the builder</RouterLink
						>
					</div>
					<p v-if="queued" class="muted" role="status">{{ queuedMessage }}</p>
				</template>

				<template v-else>
					<h2>{{ question[step] }}</h2>

					<template v-if="step === 'input' || step === 'modifier' || step === 'output'">
						<div class="choices">
							<button
								v-for="plugin in offers(step)"
								:key="plugin.name"
								type="button"
								class="choice"
								:class="{ sel: slots[step]?.plugin === plugin.name }"
								:data-offer="plugin.name"
								@click="pick(step, plugin)"
							>
								<b>{{ plugin.name }}</b>
								<span class="muted">{{ plugin.description }}</span>
								<span v-if="needsConnecting(plugin.name)" class="needs">needs {{ needsConnecting(plugin.name) }}</span>
							</button>
						</div>

						<div v-if="needsConnecting(slots[step]?.plugin)" class="connect" data-needs-service>
							<p>
								{{ slots[step]?.plugin }} uses your <b>{{ needsConnecting(slots[step]?.plugin) }}</b> account. connect it
								to carry on: you'll come straight back here.
							</p>
							<RouterLink
								:to="{ name: 'wizard', params: { service: needsConnecting(slots[step]?.plugin) } }"
								class="btn primary"
								data-service-link
								@click="parkFor(needsConnecting(slots[step]?.plugin) as string)"
								>connect {{ needsConnecting(slots[step]?.plugin) }}</RouterLink
							>
						</div>
						<SettingsForm
							v-else-if="schemaOf(step)"
							:key="`${step}:${slots[step]?.plugin}`"
							:schema="schemaOf(step) as JSONSchema"
							:value="formValues[step]"
							:issues="issuesOf(step)"
							:submit-label="null"
							@change="(value) => { const slot = slots[step as SlotStep]; if (slot) slot.settings = value; }"
						/>

						<button v-if="step === 'modifier'" type="button" class="btn skip" data-skip @click="skipModifier">
							no, leave it as it is →
						</button>
					</template>

					<template v-else-if="step === 'when'">
						<div class="choices">
							<button
								v-for="choice in whenChoices"
								:key="choice.value"
								type="button"
								class="choice"
								:class="{ sel: when === choice.value }"
								:data-when="choice.value"
								@click="chooseWhen(choice.value)"
							>
								<b>{{ choice.label }}</b><span class="muted">{{ choice.detail }}</span>
							</button>
						</div>
						<template v-if="when === 'schedule'">
							<SettingsForm
								:schema="scheduleForm"
								:value="formValues.schedule"
								:issues="scheduleProblem ?? []"
								:submit-label="null"
								@change="editSchedule"
							/>
							<p class="muted" data-time-zone>time zone: {{ browserTimeZone() }}</p>
						</template>
					</template>

					<template v-else>
						<input v-model="name" name="applet-name" class="name" :placeholder="suggestedName" :aria-invalid="nameIssues.length > 0 || undefined" />
						<p v-for="(issue, at) in nameIssues" :key="at" class="issue" role="alert">{{ issue.message }}</p>
					</template>

					<div class="nav">
						<button v-if="index > 0" type="button" class="btn" data-back @click="back">← back</button>
						<span class="spacer"></span>
						<button v-if="step === 'name'" type="button" class="btn primary" data-save @click="save">save applet</button>
						<button
							v-else-if="step !== 'modifier' || slots.modifier"
							type="button"
							class="btn primary"
							data-next
							:disabled="!complete[step]()"
							@click="next"
						>
							next →
						</button>
					</div>
				</template>
			</section>
		</div>

		<div v-if="leaving" class="scrim">
			<div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-leave">
				<p id="confirm-leave">leave without saving?</p>
				<p class="muted">your first applet isn't saved yet.</p>
				<div class="dialog-actions">
					<button type="button" class="btn" @click="leaving?.(false)">stay</button>
					<button type="button" class="btn danger" @click="leaving?.(true)">leave</button>
				</div>
			</div>
		</div>
	</AppShell>
</template>

<style scoped>
.guided { max-width: 680px; margin: 0 auto; display: grid; gap: 24px; }
.sentence { font-size: 20px; line-height: 1.6; text-align: center; margin: 0; color: #ddd; }
.sentence .plugin { color: var(--accent-fg); background: var(--accent); padding: 0 8px; border-radius: 3px; }
.sentence .trigger { color: #fff; background: var(--p2); padding: 0 8px; border-radius: 3px; }
.tabs { display: flex; justify-content: center; gap: 4px; list-style: none; margin: 0; padding: 0; }
.tabs button { background: none; border: 0; border-bottom: 2px solid var(--line); color: var(--muted); padding: 4px 10px; font: inherit; font-size: 11px; }
.tabs li.done button { border-color: var(--accent); }
.tabs li.on button { color: var(--fg); border-color: var(--p2); }
.tabs button:disabled { opacity: 0.4; }
.card { border: 1px solid var(--line); border-radius: var(--radius); background: var(--surface-1); padding: 24px; display: grid; gap: 16px; }
h2 { margin: 0; font-weight: 400; font-size: 16px; }
.choices { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 8px; }
.choice { display: grid; gap: 4px; align-content: start; text-align: left; padding: 12px; background: var(--surface-2); border: 1px solid var(--line); border-radius: var(--radius); color: var(--fg); font: inherit; }
.choice:hover { border-color: var(--muted); }
.choice.sel { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
.needs { color: var(--warn); font-size: 11px; }
.connect { border: 1px dashed var(--warn); border-radius: var(--radius); padding: 12px; display: grid; gap: 10px; justify-items: start; }
.connect p { margin: 0; }
.connect a { text-decoration: none; }
.skip { justify-self: start; }
.name { padding: 8px; background: var(--surface-2); border: 1px solid var(--line); border-radius: var(--radius); color: var(--fg); font: inherit; }
.name[aria-invalid] { border-color: var(--bad); }
.issue { margin: 0; color: var(--bad); }
.nav, .actions { display: flex; align-items: center; gap: 8px; }
.actions a { text-decoration: none; }
.spacer { flex: 1; }
.warning { margin: 0; color: var(--warn); }
</style>

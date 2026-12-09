<script setup lang="ts">
import type { ValidationIssue } from "@ultrasonics/plugin-sdk";
import { computed, ref, useId, watch } from "vue";
import type { AuthSourceChange, AuthSourceSettings } from "./api-client.ts";
import { type AuthSourceField, authSources, configurationName } from "./auth-source.ts";

const props = withDefaults(defineProps<{ settings: AuthSourceSettings; issues?: ValidationIssue[] }>(), {
	issues: () => [],
});
const emit = defineEmits<{ submit: [change: AuthSourceChange] }>();

const id = useId();
const source = ref(props.settings.source);
const trustedProxies = ref(props.settings.trustedProxies.join(", "));
const proxyUserHeader = ref(props.settings.proxyUserHeader);
watch(
	() => props.settings,
	(settings) => {
		source.value = settings.source;
		trustedProxies.value = settings.trustedProxies.join(", ");
		proxyUserHeader.value = settings.proxyUserHeader;
	},
);

const onProxy = computed(() => source.value === "proxy");
const switchingToProxy = computed(() => onProxy.value && props.settings.source !== "proxy");

/**
 * Each issue at its field, by its path's first segment so a trusted address's `[field, index]` lands
 * on the one input; any other, or one for a hidden field, above the form.
 */
const placed = computed(() => {
	const shown = new Set<PropertyKey | undefined>(
		onProxy.value ? (Object.keys(configurationName) as AuthSourceField[]) : ["source"],
	);
	const byField = new Map<PropertyKey | undefined, string[]>();
	const above: string[] = [];
	for (const { path, message } of props.issues) {
		const [field] = path;
		if (shown.has(field)) byField.set(field, [...(byField.get(field) ?? []), message]);
		else above.push(message);
	}
	return { byField, above };
});

function submit() {
	emit("submit", {
		source: source.value,
		// Blank entries are dropped, so a trailing comma isn't an address the server must refuse.
		trustedProxies: trustedProxies.value
			.split(",")
			.map((entry) => entry.trim())
			.filter((entry) => entry !== ""),
		proxyUserHeader: proxyUserHeader.value,
	});
}
</script>

<template>
	<form class="auth-source-form" novalidate @submit.prevent="submit">
		<div v-if="placed.above.length > 0" class="form-issues" role="alert">
			<p v-for="(message, index) in placed.above" :key="index">{{ message }}</p>
		</div>

		<fieldset class="choice" :disabled="settings.fixed.source">
			<label v-for="(choice, value) in authSources" :key="value" class="choice-card" :class="{ on: value === source }">
				<input v-model="source" type="radio" name="source" :value="value" />
				<span>
					<b>{{ value }}</b>
					<span class="help">{{ choice.help }}</span>
				</span>
			</label>
			<p v-if="settings.fixed.source" class="help" :data-fixed-by="configurationName.source">
				set by {{ configurationName.source }} in your configuration.
			</p>
			<p v-for="(message, index) in placed.byField.get('source') ?? []" :key="index" class="issue">{{ message }}</p>
		</fieldset>

		<template v-if="onProxy">
			<div class="field" :class="{ 'has-issue': placed.byField.has('trustedProxies') }">
				<label class="lbl" :for="`${id}-trustedProxies`">trusted addresses</label>
				<input
					:id="`${id}-trustedProxies`"
					v-model="trustedProxies"
					type="text"
					name="trustedProxies"
					placeholder="172.30.0.2"
					:disabled="settings.fixed.trustedProxies"
					:aria-invalid="placed.byField.has('trustedProxies') || undefined"
				/>
				<p class="help">your reverse proxy's own address. name that one address, not its subnet.</p>
				<p v-if="settings.fixed.trustedProxies" class="help" :data-fixed-by="configurationName.trustedProxies">
					set by {{ configurationName.trustedProxies }} in your configuration.
				</p>
				<p v-for="(message, index) in placed.byField.get('trustedProxies') ?? []" :key="index" class="issue">
					{{ message }}
				</p>
			</div>
			<div class="field" :class="{ 'has-issue': placed.byField.has('proxyUserHeader') }">
				<label class="lbl" :for="`${id}-proxyUserHeader`">login header</label>
				<input
					:id="`${id}-proxyUserHeader`"
					v-model="proxyUserHeader"
					type="text"
					name="proxyUserHeader"
					placeholder="Remote-User"
					:disabled="settings.fixed.proxyUserHeader"
					:aria-invalid="placed.byField.has('proxyUserHeader') || undefined"
				/>
				<p class="help">the header your proxy puts the logged-in user's name in.</p>
				<p v-if="settings.fixed.proxyUserHeader" class="help" :data-fixed-by="configurationName.proxyUserHeader">
					set by {{ configurationName.proxyUserHeader }} in your configuration.
				</p>
				<p v-for="(message, index) in placed.byField.get('proxyUserHeader') ?? []" :key="index" class="issue">
					{{ message }}
				</p>
			</div>
		</template>

		<p v-if="switchingToProxy" class="warning" role="note" data-lockout-note>
			save this from a page you opened through your proxy. ultrasonics refuses it otherwise, so you can't lock
			yourself out.
		</p>
		<div class="actions">
			<button type="submit" class="btn primary">save</button>
		</div>
	</form>
</template>

<style scoped>
.auth-source-form { display: grid; gap: 16px; }
.help, .warning, .issue, .form-issues { overflow-wrap: anywhere; }
.choice { border: 0; padding: 0; margin: 0; display: grid; gap: 8px; }
.choice-card { display: flex; gap: 10px; align-items: flex-start; padding: 12px; border: 1px solid var(--line); border-radius: var(--radius); background: var(--surface-2); cursor: pointer; }
.choice-card.on { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
.choice:disabled .choice-card { cursor: not-allowed; opacity: 0.6; }
.choice-card input { accent-color: var(--accent); margin-top: 3px; }
.choice-card > span { display: grid; gap: 4px; }
.lbl { display: block; margin-bottom: 4px; }
.help { color: var(--muted); font-size: 0.9em; margin: 4px 0 0; }
.warning { margin: 0; padding: 8px 10px; border: 1px solid var(--warn); border-radius: var(--radius); color: var(--fg); }
.issue { color: var(--bad); font-size: 0.9em; margin: 4px 0 0; }
.field input { width: 100%; padding: 8px 10px; border: 1px solid var(--line); border-radius: var(--radius); background: var(--bg); color: var(--fg); }
.field input:disabled { color: var(--muted); cursor: not-allowed; }
.field.has-issue input { border-color: var(--bad); }
.form-issues { padding: 10px 12px; border: 1px solid var(--bad); border-radius: var(--radius); color: var(--bad); }
.form-issues p { margin: 0; }
</style>

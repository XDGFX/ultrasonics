<script setup lang="ts">
import type { ValidationIssue } from "@ultrasonics/plugin-sdk";
import { computed, ref, watch } from "vue";
import type { NetworkAccess, NetworkAccessChange } from "./api-client.ts";
import { NETWORK_ACCESS_SETTING, networkAccessChoices } from "./network-access.ts";

const props = withDefaults(defineProps<{ settings: NetworkAccess; issues?: ValidationIssue[] }>(), {
	issues: () => [],
});
const emit = defineEmits<{ submit: [change: NetworkAccessChange] }>();

const open = ref(props.settings.open);
watch(
	() => props.settings,
	(settings) => {
		open.value = settings.open;
	},
);

/** Issues at `open` sit under the choices; any other above the form. */
const placed = computed(() => ({
	atOpen: props.issues.filter(({ path }) => path[0] === "open").map(({ message }) => message),
	above: props.issues.filter(({ path }) => path[0] !== "open").map(({ message }) => message),
}));
</script>

<template>
	<form class="network-access-form" novalidate @submit.prevent="emit('submit', { open })">
		<div v-if="placed.above.length > 0" class="form-issues" role="alert">
			<p v-for="(message, index) in placed.above" :key="index">{{ message }}</p>
		</div>

		<fieldset class="choice" :disabled="settings.fixed">
			<label
				v-for="choice in networkAccessChoices"
				:key="choice.label"
				class="choice-card"
				:class="{ on: choice.open === open }"
			>
				<input v-model="open" type="radio" name="open" :value="choice.open" />
				<span>
					<b>{{ choice.label }}</b>
					<span class="help">{{ choice.help }}</span>
				</span>
			</label>
			<p v-if="settings.fixed" class="help" :data-fixed-by="NETWORK_ACCESS_SETTING">
				set by {{ NETWORK_ACCESS_SETTING }} in your configuration.
			</p>
			<p v-for="(message, index) in placed.atOpen" :key="index" class="issue">{{ message }}</p>
		</fieldset>

		<div class="actions">
			<button type="submit" class="btn primary">save</button>
		</div>
	</form>
</template>

<style scoped>
.network-access-form { display: grid; gap: 16px; }
.help, .issue, .form-issues { overflow-wrap: anywhere; }
.choice { border: 0; padding: 0; margin: 0; display: grid; gap: 8px; }
.choice-card { display: flex; gap: 10px; align-items: flex-start; padding: 12px; border: 1px solid var(--line); border-radius: var(--radius); background: var(--surface-2); cursor: pointer; }
.choice-card.on { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
.choice:disabled .choice-card { cursor: not-allowed; opacity: 0.6; }
.choice-card input { accent-color: var(--accent); margin-top: 3px; }
.choice-card > span { display: grid; gap: 4px; }
.help { color: var(--muted); font-size: 0.9em; margin: 4px 0 0; }
.issue { color: var(--bad); font-size: 0.9em; margin: 4px 0 0; }
.form-issues { padding: 10px 12px; border: 1px solid var(--bad); border-radius: var(--radius); color: var(--bad); }
.form-issues p { margin: 0; }
</style>

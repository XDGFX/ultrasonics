<script setup lang="ts">
import type { ValidationIssue } from "@ultrasonics/plugin-sdk";
import { computed, onMounted, ref } from "vue";
import {
	type AuthSourceChange,
	type AuthSourceSettings,
	type CheckResult,
	type NetworkAccess,
	type NetworkAccessChange,
	type PluginInfo,
	type ServiceStatus,
	type UpdateCheckSetting,
	useApi,
} from "./api-client.ts";
import AppShell from "./AppShell.vue";
import { authSources, configurationName } from "./auth-source.ts";
import AuthSourceForm from "./AuthSourceForm.vue";
import NetworkAccessForm from "./NetworkAccessForm.vue";
import { NETWORK_ACCESS_SETTING, networkAccessLabel, SAVED_FOR_NEXT_START } from "./network-access.ts";
import SettingsForm from "./SettingsForm.vue";
import { statusDetail, wizardAction } from "./service-status.ts";

const api = useApi();
const services = ref<ServiceStatus[]>([]);
const catalogue = ref<PluginInfo[]>([]);
const version = ref<string>();
const updateCheck = ref<UpdateCheckSetting | null>(null);
const authSource = ref<AuthSourceSettings>();
const networkAccess = ref<NetworkAccess | null>(null);
onMounted(async () => {
	const [listed, plugins, instance, sourceSettings, access, dailyCheck] = await Promise.all([
		api.services.list(),
		api.plugins(),
		api.instance(),
		api.authSource.get(),
		api.networkAccess.get(),
		api.updateCheck.get(),
	]);
	services.value = listed;
	catalogue.value = plugins;
	version.value = instance.version;
	authSource.value = sourceSettings;
	networkAccess.value = access;
	updateCheck.value = dailyCheck;
});

const shell = ref<InstanceType<typeof AppShell>>();

async function switchDailyCheck() {
	if (!updateCheck.value) return;
	const result = await api.updateCheck.save({ on: !updateCheck.value.on });
	if (result.ok) updateCheck.value = result.value;
}

const checking = ref(false);
const checked = ref<{ kind: "update" | "current" | "failed"; text: string }>();

async function checkNow() {
	checking.value = true;
	checked.value = undefined;
	try {
		const result = await api.updateCheck.now();
		if (!result.ok) checked.value = { kind: "failed", text: result.message };
		else if (result.update) {
			checked.value = { kind: "update", text: `${result.update.version} is out. see the notice above.` };
			await shell.value?.refresh();
		} else checked.value = { kind: "current", text: `up to date: there's nothing newer than ${version.value}.` };
	} finally {
		checking.value = false;
	}
}

const editingAuthSource = ref<{ issues: ValidationIssue[]; saved: boolean }>();

function editAuthSource() {
	editing.value = undefined;
	editingNetworkAccess.value = undefined;
	editingAuthSource.value = { issues: [], saved: false };
}

const editingNetworkAccess = ref<{ issues: ValidationIssue[]; saved?: string }>();

function editNetworkAccess() {
	editing.value = undefined;
	editingAuthSource.value = undefined;
	editingNetworkAccess.value = { issues: [] };
}

async function saveNetworkAccess(change: NetworkAccessChange) {
	const current = editingNetworkAccess.value;
	if (!current) return;
	const result = await api.networkAccess.save(change);
	current.issues = result.ok ? [] : result.issues;
	current.saved = undefined;
	if (!result.ok) return;
	networkAccess.value = result.value;
	current.saved = result.value.open === result.value.listeningOpen ? "saved." : SAVED_FOR_NEXT_START;
}

async function saveAuthSource(change: AuthSourceChange) {
	const current = editingAuthSource.value;
	if (!current) return;
	const result = await api.authSource.save(change);
	current.issues = result.ok ? [] : result.issues;
	current.saved = result.ok;
	if (result.ok) authSource.value = result.value;
}

const configurable = computed(() =>
	catalogue.value.filter((plugin) => plugin.persistentSettings || plugin.checkable),
);

/** A check's answer: the plugin's own result, or the issues that kept its `test()` from running. */
type Checked = CheckResult | { ok: "issues" };

const editing = ref<{
	plugin: PluginInfo;
	value: unknown;
	issues: ValidationIssue[];
	saved: boolean;
	checking: boolean;
	checked?: Checked;
}>();

async function edit(plugin: PluginInfo) {
	const stored = await api.settings.get(plugin.name);
	editingAuthSource.value = undefined;
	editingNetworkAccess.value = undefined;
	editing.value = { plugin, ...stored, saved: false, checking: false };
}

async function save(value: Record<string, unknown>) {
	const current = editing.value;
	if (!current) return;
	const result = await api.settings.save(current.plugin.name, value);
	current.issues = result.ok ? [] : result.issues;
	current.saved = result.ok;
	current.checked = undefined;
}

async function check() {
	const current = editing.value;
	if (!current) return;
	current.checking = true;
	try {
		const result = await api.settings.check(current.plugin.name);
		if (result.ok) current.checked = result.value;
		else {
			current.issues = result.issues;
			current.checked = { ok: "issues" };
		}
	} finally {
		current.checking = false;
	}
}

function closePanel() {
	editing.value = undefined;
	editingAuthSource.value = undefined;
	editingNetworkAccess.value = undefined;
}

const statusGlyph: Record<ServiceStatus["status"]["kind"], string> = {
	connected: "✓",
	"not-connected": "–",
	failed: "✗",
};

const checkState = (checked: Checked) =>
	checked.ok === true ? "ok" : checked.ok === "issues" ? "issues" : checked.code;
</script>

<template>
	<AppShell ref="shell" :crumbs="[{ label: 'settings' }]">
		<h3 class="key">services:</h3>
		<div v-for="entry in services" :key="entry.service" class="row" :data-service="entry.service">
			<span class="st" :data-status="entry.status.kind">{{ statusGlyph[entry.status.kind] }}</span>
			<span class="tag-cell"
				><span class="tag" :data-status="entry.status.kind" :data-needs-action="entry.status.kind !== 'connected'">{{
					entry.service
				}}</span></span
			>
			<span class="muted">{{ statusDetail(entry.status) }} · used by {{ entry.usedBy.join(", ") }}</span>
			<span class="acts">
				<RouterLink :to="{ name: 'wizard', params: { service: entry.service } }" :title="`connect ${entry.service}`">{{
					wizardAction[entry.status.kind]
				}}</RouterLink>
			</span>
		</div>

		<h3 class="key">plugins:</h3>
		<div v-for="plugin in configurable" :key="plugin.name" class="row plugin" :data-plugin="plugin.name">
			<span class="what"><b>{{ plugin.name }}</b>&nbsp;<span class="muted">· {{ plugin.description }}</span></span>
			<span class="acts"><button type="button" title="edit settings" @click="edit(plugin)">✎</button></span>
		</div>

		<template v-if="authSource">
			<h3 class="key">auth source:</h3>
			<div class="row setting" :data-auth-source="authSource.source">
				<span class="what"
					><b>{{ authSource.source }}</b>&nbsp;<span class="muted"
						>· {{ authSources[authSource.source].summary
						}}<span v-if="authSource.fixed.source" :data-fixed-by="configurationName.source"> · set by {{ configurationName.source }}</span></span
					></span
				>
				<span class="acts"><button type="button" title="edit auth source" @click="editAuthSource">✎</button></span>
			</div>
		</template>

		<template v-if="networkAccess">
			<h3 class="key">network access:</h3>
			<div class="row setting" :data-network-access="networkAccess.open ? 'open' : 'closed'">
				<span class="what"
					><b>{{ networkAccessLabel(networkAccess.open) }}</b
					><span v-if="networkAccess.fixed" class="muted" :data-fixed-by="NETWORK_ACCESS_SETTING">
						· set by {{ NETWORK_ACCESS_SETTING }}</span
					><span v-if="networkAccess.open !== networkAccess.listeningOpen" class="muted" data-next-start>
						· from the next start</span
					></span
				>
				<span class="acts"><button type="button" title="edit network access" @click="editNetworkAccess">✎</button></span>
			</div>
		</template>

		<template v-if="updateCheck">
			<h3 class="key">updates:</h3>
			<div class="row setting" :data-update-check="updateCheck.on ? 'on' : 'off'">
				<span class="what"
					><b>{{ updateCheck.on ? "checked daily" : "not checked daily" }}</b
					><span class="muted"> · asks api.github.com for the list of releases, and sends nothing about this install</span
					><span v-if="updateCheck.fixed" class="muted" data-fixed-by="UPDATE_CHECK"> · set by UPDATE_CHECK</span></span
				>
				<span class="acts"
					><button v-if="!updateCheck.fixed" type="button" data-action="switch-update-check" @click="switchDailyCheck">
						{{ updateCheck.on ? "turn off" : "turn on" }}</button
					><button type="button" data-action="check-now" :disabled="checking" @click="checkNow">
						{{ checking ? "checking…" : "check now" }}
					</button></span
				>
			</div>
			<p v-if="checked" class="checked" :class="{ failed: checked.kind === 'failed' }" role="status" :data-checked="checked.kind">
				{{ checked.text }}
			</p>
		</template>

		<p v-if="version" class="muted version" data-version>ultrasonics {{ version }}</p>

		<template v-if="editingAuthSource && authSource" #panel>
			<div class="panel-head">
				<h3>auth source</h3>
				<button type="button" class="close" title="close" data-close @click="closePanel">×</button>
			</div>
			<AuthSourceForm :settings="authSource" :issues="editingAuthSource.issues" @submit="saveAuthSource" />
			<p v-if="editingAuthSource.saved" class="accent" role="status" data-saved>saved.</p>
		</template>
		<template v-else-if="editingNetworkAccess && networkAccess" #panel>
			<div class="panel-head">
				<h3>network access</h3>
				<button type="button" class="close" title="close" data-close @click="closePanel">×</button>
			</div>
			<NetworkAccessForm :settings="networkAccess" :issues="editingNetworkAccess.issues" @submit="saveNetworkAccess" />
			<p v-if="editingNetworkAccess.saved" class="accent" role="status" data-saved>{{ editingNetworkAccess.saved }}</p>
		</template>
		<template v-else-if="editing" #panel>
			<div class="panel-head">
				<h3><span class="key">plugin:</span> {{ editing.plugin.name }}</h3>
				<button type="button" class="close" title="close" data-close @click="closePanel">×</button>
			</div>
			<SettingsForm
				v-if="editing.plugin.persistentSettings"
				:key="editing.plugin.name"
				:schema="editing.plugin.persistentSettings"
				:value="editing.value"
				:issues="editing.issues"
				@submit="save"
			/>
			<p v-if="editing.saved" class="accent" role="status" data-saved>saved.</p>
			<div v-if="editing.plugin.checkable" class="check">
				<button type="button" class="btn" data-check :disabled="editing.checking" @click="check">
					{{ editing.checking ? "checking…" : "check" }}
				</button>
				<p
					v-if="editing.checked"
					role="status"
					:class="editing.checked.ok === true ? 'accent' : 'failed'"
					:data-check-result="checkState(editing.checked)"
				>
					<template v-if="editing.checked.ok === true">ok.</template>
					<template v-else-if="editing.checked.ok === 'issues'">fix the settings above first.</template>
					<template v-else
						><b>{{ editing.checked.code }}</b> · {{ editing.checked.message }}</template
					>
				</p>
			</div>
		</template>
	</AppShell>
</template>

<style scoped>
h3 { font-weight: 400; margin: 0 0 12px; }
h3.key:not(:first-child) { margin-top: 28px; }
.row { grid-template-columns: 34px auto 1fr auto; }
.row.plugin, .row.setting { grid-template-columns: 1fr auto; }
.st { justify-content: center; background: var(--surface-1); }
.tag-cell { padding: 0; }
.tag { height: 100%; display: flex; align-items: center; padding: 4px 10px; background: var(--accent); color: var(--accent-fg); }
/* Only connected is filled; magenta is a brand colour and read as "on", so it is not used here. */
.st[data-status="connected"] { color: var(--accent); }
.st[data-status="not-connected"] { color: var(--muted); }
.st[data-status="failed"] { color: var(--bad); }
.tag[data-status="not-connected"] { background: none; color: var(--muted); }
.tag[data-status="failed"] { background: none; color: var(--bad); }
.panel-head { display: flex; align-items: flex-start; gap: 8px; }
.panel-head h3 { flex: 1; }
.close { padding: 0 8px; background: none; border: 0; color: var(--muted); font: inherit; font-size: 16px; line-height: 1; }
.close:hover { color: var(--fg); }
.acts { padding: 0; }
.acts a, .acts button { padding: 8px 12px; color: #fff; background: none; border: 0; text-decoration: none; }
.acts a:hover, .acts button:hover { background: var(--accent); color: var(--accent-fg); }
.check { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-top: 16px; }
.check p { margin: 0; }
.version { margin: 28px 0 0; }
.checked { margin: 8px 0 0; color: var(--muted); }
.checked.failed { color: var(--bad); }
.check .failed { padding: 10px 12px; border: 1px solid var(--bad); border-radius: var(--radius); color: var(--bad); }
</style>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { type RouteLocationRaw, useRoute } from "vue-router";
import { type InstanceInfo, useApi } from "./api-client.ts";
import {
	DOCKER_PULL,
	downloaded,
	downloadedLabel,
	INSTANCE_REFRESH_MS,
	type UpdateState,
	useAppUpdate,
} from "./app-update.ts";
import { formatWhen } from "./clock.ts";
import CopyValue from "./CopyValue.vue";
import { MARK } from "./logo-assets.ts";

export interface Crumb {
	label: string;
	to?: RouteLocationRaw;
}

defineProps<{ crumbs: Crumb[] }>();

const api = useApi();
const route = useRoute();
const instance = ref<InstanceInfo>();
async function refresh() {
	instance.value = await api.instance();
}
// Read again whenever the page comes back into view and every so often, so a page left open
// shows a release the check finds without a reload.
const refreshWhenShown = () => {
	if (document.visibilityState === "visible") void refresh().catch(() => undefined);
};
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(async () => {
	document.addEventListener("visibilitychange", refreshWhenShown);
	timer = setInterval(refreshWhenShown, INSTANCE_REFRESH_MS);
	await refresh();
});
onBeforeUnmount(() => {
	document.removeEventListener("visibilitychange", refreshWhenShown);
	clearInterval(timer);
});
defineExpose({ refresh });

async function dismissExposure() {
	await api.dismissExposure();
	if (instance.value) instance.value.exposure = null;
}

/** Dismisses the version the notice shows, never a newer one found since the screen loaded. */
async function dismissUpdate(version: string) {
	await api.dismissUpdate(version);
	if (instance.value) instance.value.update = null;
}

const section = computed(() => route.meta.section);

const { state: updating, install } = useAppUpdate(api);

/** The bar under the notice while updating: how full, `undefined` for a size not known, and what it says. */
const bar = computed((): { fill: number | undefined; text: string } | undefined => {
	const state = updating.value;
	if (state.kind === "restarting") return { fill: 1, text: "restarting on the new version…" };
	if (state.kind !== "installing") return undefined;
	const { progress } = state;
	if (!progress) return { fill: 0, text: "starting the download…" };
	if (progress.total && progress.received >= progress.total) {
		return { fill: 1, text: "checking it, and putting it in place…" };
	}
	return { fill: downloaded(progress), text: `downloading: ${downloadedLabel(progress)}` };
});
const updateLabel: Record<UpdateState["kind"], string> = {
	idle: "update and restart",
	installing: "downloading…",
	restarting: "restarting…",
	failed: "try again",
	slow: "try again",
};
</script>

<template>
	<div class="shell">
		<nav class="rail" aria-label="main">
			<RouterLink to="/" class="brand" aria-label="ultrasonics">
				<img :src="`/${MARK}`" alt="" width="32" height="32" />
			</RouterLink>
			<RouterLink to="/" class="r" :class="{ on: section === 'applets' }" :data-active="section === 'applets'" title="applets">
				<!-- Drawn, not typed: Roboto Mono has no ▦ or ⚙, and the fallback renders them tiny. -->
				<svg aria-hidden="true" viewBox="0 0 20 20" width="20" height="20">
					<rect x="2.5" y="2.5" width="6" height="6" /><rect x="11.5" y="2.5" width="6" height="6" />
					<rect x="2.5" y="11.5" width="6" height="6" /><rect x="11.5" y="11.5" width="6" height="6" />
				</svg>
				<small>applets</small>
			</RouterLink>
			<RouterLink to="/settings" class="r" :class="{ on: section === 'settings' }" :data-active="section === 'settings'" title="settings">
				<svg aria-hidden="true" viewBox="0 0 20 20" width="20" height="20">
					<circle cx="10" cy="10" r="2.75" />
					<path
						d="M8.6 2.5h2.8l.4 2.1 1.5.8 2-.8 1.4 2.4-1.6 1.4v1.7l1.6 1.4-1.4 2.4-2-.8-1.5.8-.4 2.1H8.6l-.4-2.1-1.5-.8-2 .8-1.4-2.4 1.6-1.4V9.2L3.3 7.8l1.4-2.4 2 .8 1.5-.8z"
					/>
				</svg>
				<small>settings</small>
			</RouterLink>
		</nav>
		<div class="main">
			<!-- One wrapper, so the banner and the notice together still take only the grid's first row. -->
			<div class="notices">
				<div v-if="instance?.exposure" class="banner" role="status" data-banner="exposed">
					<p>
						⚠ this instance was reached from the public address
						<code data-exposure="address">{{ instance.exposure.address }}</code> at
						<span data-exposure="at">{{ formatWhen(instance.exposure.at) }}</span>, while it asked nobody
						to log in. anyone who could reach it could use it.
					</p>
					<button type="button" class="btn" data-action="dismiss-exposure" @click="dismissExposure">dismiss</button>
				</div>
				<div v-if="instance?.update" class="notice" role="status" data-notice="update">
					<p>
						<span class="key">update:</span> ultrasonics
						<b data-update="version">{{ instance.update.version }}</b> is out. this install runs
						<b data-update="running">{{ instance.version }}</b>.
					</p>
					<button
						v-if="instance.updates === 'in-app'"
						type="button"
						class="btn primary"
						data-action="install-update"
						:disabled="updating.kind === 'installing' || updating.kind === 'restarting'"
						@click="install(instance.update.version, instance.version)"
					>
						{{ updateLabel[updating.kind] }}
					</button>
					<a :href="instance.update.url" class="btn" target="_blank" rel="noopener noreferrer" data-action="release-notes"
						>release notes</a
					>
					<button type="button" class="btn" data-action="dismiss-update" @click="dismissUpdate(instance.update.version)">
						dismiss
					</button>
					<div v-if="instance.updates === 'docker'" class="pull" data-update="docker">
						<span class="muted">to update:</span> <CopyValue :value="DOCKER_PULL" />
					</div>
					<div v-if="bar" class="progress" data-update="progress">
						<div
							class="track"
							role="progressbar"
							aria-label="updating"
							aria-valuemin="0"
							aria-valuemax="100"
							:aria-valuenow="bar.fill === undefined ? undefined : Math.round(bar.fill * 100)"
						>
							<div class="fill" :class="{ unknown: bar.fill === undefined }" :style="{ width: `${(bar.fill ?? 1) * 100}%` }" />
						</div>
						<span class="muted" data-update="progress-text">{{ bar.text }}</span>
					</div>
					<p v-if="updating.kind === 'failed'" class="failed" role="alert" data-update="failed">✗ {{ updating.message }}</p>
					<p v-else-if="updating.kind === 'slow'" class="failed" role="alert" data-update="slow">
						ultrasonics hasn't come back yet. reload the page in a moment; if it still doesn't answer, open it again.
					</p>
				</div>
			</div>
			<header class="bar">
				<nav aria-label="breadcrumb">
					<ol class="crumbs">
						<li v-for="(crumb, index) in crumbs" :key="index">
							<RouterLink v-if="crumb.to" :to="crumb.to">{{ crumb.label }}</RouterLink>
							<b v-else>{{ crumb.label }}</b>
						</li>
					</ol>
				</nav>
				<span class="spacer"></span>
				<slot name="actions" />
			</header>
			<div class="body" :class="{ full: !$slots.panel }">
				<main class="content"><div class="centred"><slot /></div></main>
				<aside v-if="$slots.panel" class="panel"><slot name="panel" /></aside>
			</div>
		</div>
	</div>
</template>

<style scoped>
/* Pinned to the viewport so the content and the panel scroll on their own, not the page. */
.shell { display: grid; grid-template-columns: 56px 1fr; height: 100vh; height: 100dvh; overflow: hidden; }
.rail { position: sticky; top: 0; height: 100vh; display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 12px 0; border-right: 1px solid var(--line); background: rgb(17 17 17 / 0.9); }
.brand { margin-bottom: 14px; }
.brand img { display: block; image-rendering: pixelated; }
.r { width: 48px; padding: 6px 0; border-radius: var(--radius); display: grid; place-items: center; gap: 2px; color: var(--muted); text-decoration: none; }
.r svg { fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linejoin: round; }
.r small { font-size: 9px; }
.r:hover, .r.on { background: var(--surface-2); color: var(--fg); }
.main { display: grid; grid-template-rows: auto 48px minmax(0, 1fr); min-width: 0; min-height: 0; }
.notices { grid-row: 1; min-width: 0; }
.banner, .notice { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: 8px 16px; border-bottom: 1px solid; background: var(--surface-1); }
.banner { border-color: var(--warn); color: var(--warn); }
.notice { border-color: var(--accent); }
.notice b { color: var(--accent); font-weight: 400; }
/* The basis is where the actions drop beneath the text, on a screen too narrow for both. */
.banner p, .notice p { flex: 1 1 280px; margin: 0; line-height: 1.5; }
.notice .btn { white-space: nowrap; }
.notice .pull { flex-basis: 100%; display: flex; align-items: center; gap: 8px; }
.notice .failed { flex-basis: 100%; margin: 0; color: var(--bad); }
/* Square, in blocks, as the mark and the disk image's arrow are drawn. */
.notice .progress { flex-basis: 100%; display: flex; align-items: center; gap: 12px; }
.progress .track { flex: 0 1 320px; height: 10px; padding: 2px; border: 1px solid var(--line); background: var(--bg); }
.progress .fill {
	height: 100%; max-width: 100%; transition: width 0.4s steps(8);
	background: repeating-linear-gradient(90deg, var(--accent) 0 6px, transparent 6px 8px);
}
.progress .fill.unknown { animation: blocks 1s steps(4) infinite; }
@keyframes blocks { to { background-position: 8px 0; } }
@media (prefers-reduced-motion: reduce) {
	.progress .fill { transition: none; }
	.progress .fill.unknown { animation: none; }
}
.bar { grid-row: 2; display: flex; align-items: center; gap: 8px; padding: 0 16px; border-bottom: 1px solid var(--line); background: rgb(17 17 17 / 0.85); }
.crumbs { display: flex; gap: 8px; margin: 0; padding: 0; list-style: none; color: var(--muted); }
.crumbs li + li::before { content: "›"; margin-right: 8px; }
.crumbs a { color: var(--muted); text-decoration: none; }
.crumbs a:hover { color: var(--fg); }
.crumbs b { color: var(--accent); font-weight: 400; }
.spacer { flex: 1; }
.body { grid-row: 3; display: grid; grid-template-columns: 1fr 340px; min-height: 0; }
.body.full { grid-template-columns: 1fr; }
.content { min-width: 0; padding: 40px 28px; overflow: auto; }
.centred { max-width: 1100px; margin: 0 auto; }
.panel { border-left: 1px solid var(--line); padding: 16px; background: rgb(21 21 21 / 0.95); overflow: auto; }
</style>

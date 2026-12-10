<script setup lang="ts">
import AppShell from "./AppShell.vue";
import LogoLockup from "./LogoLockup.vue";
import LogoMosaic from "./LogoMosaic.vue";
import V1ImportNotice from "./V1ImportNotice.vue";
</script>

<template>
	<AppShell :crumbs="[{ label: 'welcome' }]">
		<div class="welcome-page">
			<LogoMosaic class="hero-mosaic" />
			<div class="first-run">
				<div class="hero-lockup"><LogoLockup /></div>
				<p class="muted tagline">do more with your music.</p>
				<V1ImportNotice />
				<!-- Services are connected as an applet needs them, so the one next step is an applet. -->
				<RouterLink :to="{ name: 'guided-applet' }" class="btn primary start" data-start>make your first applet</RouterLink>
			</div>
		</div>
	</AppShell>
</template>

<style scoped>
.first-run { max-width: 640px; margin: 0 auto; padding-top: 24px; display: flex; flex-direction: column; align-items: center; }
/* The mosaic is for full size only (ADR-0027 §2), judged by the room it gets; below it the lockup stands in. */
.welcome-page { container-type: inline-size; }
.hero-mosaic { height: clamp(220px, 36vh, 380px); margin-top: -24px; }
.hero-lockup { display: none; font-size: 48px; text-align: center; margin: 0 0 8px; }
@container (max-width: 760px) {
	.hero-mosaic { display: none; }
	.hero-lockup { display: block; }
}
.tagline { text-align: center; margin: 0 0 28px; }
.first-run [data-notice="v1-import"] { align-self: stretch; margin-bottom: 20px; }
.start { margin-top: 8px; padding: 10px 20px; text-decoration: none; }
</style>

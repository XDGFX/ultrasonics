import { fileURLToPath } from "node:url";
import { defineConfig } from "vitepress";
import { pluginSidebar } from "../src/sidebar.ts";

// The repository's GitHub Pages path, which never changes because a published URL is kept.
const base = "/ultrasonics/";

export default defineConfig({
	title: "ultrasonics",
	description: "Sync music playlists between services.",
	lang: "en-GB",
	base,
	srcDir: "pages",
	cleanUrls: true,
	// ADR-0025 defines no light palette.
	appearance: "force-dark",
	// VitePress adds the base to theme links, but not to `head`.
	head: [["link", { rel: "icon", type: "image/svg+xml", href: `${base}mark.svg` }]],
	themeConfig: {
		logo: { src: "/mark.svg", alt: "" },
		nav: [{ text: "github", link: "https://github.com/XDGFX/ultrasonics" }],
		sidebar: [
			{
				text: "get started",
				items: [
					{ text: "install with docker compose", link: "/install" },
					{ text: "first run", link: "/first-run" },
				],
			},
			{
				text: "guides",
				items: [
					{ text: "building an applet", link: "/applets" },
					{ text: "schedules and webhooks", link: "/schedules-and-webhooks" },
					{ text: "connecting other tools", link: "/connecting-other-tools" },
					{ text: "behind a reverse proxy", link: "/reverse-proxy" },
					{ text: "troubleshooting", link: "/troubleshooting" },
				],
			},
			{
				text: "plugins",
				// `build` and `dev` run `generate` first, so the pages are there to read.
				items: [
					{ text: "all plugins", link: "/plugins/" },
					...pluginSidebar(fileURLToPath(new URL("../pages/plugins", import.meta.url))).map(
						(group) => ({ ...group, collapsed: false }),
					),
				],
			},
			{
				text: "coming from v1",
				items: [
					{ text: "upgrading from v1", link: "/v1/upgrading" },
					{ text: "what was dropped from v1, and why", link: "/v1/dropped" },
				],
			},
		],
		search: {
			provider: "local",
			options: {
				translations: { button: { buttonText: "search", buttonAriaLabel: "search" } },
			},
		},
		outline: { label: "on this page" },
		docFooter: { prev: "previous", next: "next" },
		sidebarMenuLabel: "menu",
		returnToTopLabel: "return to top",
		notFound: {
			title: "page not found",
			quote: "This page doesn't exist, or it has moved.",
			linkLabel: "go to the home page",
			linkText: "take me home",
		},
	},
});

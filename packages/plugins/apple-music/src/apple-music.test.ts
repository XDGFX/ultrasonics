import { afterEach, describe, expect, test } from "bun:test";
import {
	createRunContext,
	type LogEntry,
	type Plugin,
	RunPayload,
	type SongDictInput,
	StrictSongDict,
} from "@ultrasonics/plugin-sdk";
import {
	editedPage,
	type FakeAppleMusic,
	type FakePlaylist,
	fixture,
	html,
	itemsOf,
	linkTo,
	missingId,
	pagePath,
	playlists,
	type Route,
	type SavedPage,
	startFakeAppleMusic,
	unreachableSiteBase,
} from "../test/fake-apple-music.ts";
import { layoutFault } from "./apple-music-error.ts";
import { type AppleMusicPluginOptions, createAppleMusicPlugin } from "./index.ts";
import { refusal } from "./input-settings.ts";
import { maxPageBytes } from "./page-request.ts";

let fake: FakeAppleMusic | undefined;
afterEach(async () => {
	await fake?.stop();
	fake = undefined;
});

function serve(...routes: Route[]): FakeAppleMusic {
	fake = startFakeAppleMusic(routes);
	return fake;
}

/** Runs the `inputs` handler through the SDK harness, as the runner would. */
async function readInputs(
	options: AppleMusicPluginOptions,
	playlistLinks: string,
): Promise<{ songs: SongDictInput; logs: LogEntry[] }> {
	const plugin: Plugin = createAppleMusicPlugin(options);
	const logs: LogEntry[] = [];
	const payload = RunPayload.parse({
		component: "inputs",
		appletId: "applet",
		runId: "run",
		deadlineMs: Date.now() + 60_000,
		configDir: "/nonexistent",
		persistent: {},
		instance: plugin.instanceSettings.inputs?.parse({ playlists: playlistLinks }),
	});
	const context = createRunContext(
		payload,
		{
			credentials: async () => {
				throw new Error("apple-music asked for credentials");
			},
			log: (entry) => logs.push(entry),
		},
		{ declaresAuth: false },
	);
	const songs = await plugin.run.inputs?.(context);
	if (songs === undefined) throw new Error("apple-music has no inputs handler");
	return { songs, logs };
}

const lines = (logs: LogEntry[], level: LogEntry["level"]) =>
	logs.filter((entry) => entry.level === level).map((entry) => entry.message);

/** Answers a playlist's canonical address with `body`, whatever the saved page says. */
const pageRoute =
	(playlist: FakePlaylist, body: string, status = 200): Route =>
	(request) =>
		request.path === pagePath(playlist) ? html(body, status) : undefined;

/** The saved page of `playlist`, rewritten by `edit`, served in its place. */
const edited = async (playlist: FakePlaylist, edit: (page: SavedPage) => void) =>
	pageRoute(playlist, await editedPage(playlist.fixture, edit));

const header = (page: SavedPage) => itemsOf(page, "containerDetailHeaderLockup")[0] ?? {};
const tracks = (page: SavedPage) => itemsOf(page, "trackLockup");

describe("reading a shared playlist", () => {
	test("maps the playlist and its songs into the song dict", async () => {
		const { siteBase } = serve();
		const { songs } = await readInputs({ siteBase }, linkTo(playlists.hits));

		expect(StrictSongDict.safeParse(songs).success).toBe(true);
		expect(songs.playlists).toHaveLength(1);
		const [playlist] = songs.playlists;
		expect(playlist?.name).toBe("Today’s Hits");
		expect(playlist?.id).toEqual({ "apple-music": "pl.f4d106fed2bd41149aaacabb233eb5eb" });
		expect(playlist?.songs).toHaveLength(100);
		expect(playlist?.songs[1]).toEqual({
			title: "Coming Up Roses",
			artists: ["Harry Styles"],
			album: "Kiss All The Time. Disco, Occasionally.",
			durationMs: 248_867,
			explicit: false,
			id: { "apple-music": "1870984045" },
		});
	});

	test("lists every credited artist, and drops Apple's display suffix from an album", async () => {
		const { siteBase } = serve();
		const { songs } = await readInputs({ siteBase }, linkTo(playlists.hits));

		const read = songs.playlists[0]?.songs ?? [];
		expect(read[6]).toEqual({
			title: "Movin' To The Sun",
			artists: ["HUGEL", "Imael Angel", "Ultra Naté"],
			album: "Movin' To The Sun",
			durationMs: 142_200,
			explicit: false,
			id: { "apple-music": "6769070199" },
		});
		expect(read[28]).toEqual({
			title: "HEAVEN",
			artists: ["JENNIE"],
			album: "Fallen Angel",
			durationMs: 186_721,
			explicit: true,
			id: { "apple-music": "6804046964" },
		});
	});

	test("carries the description without Apple's markup", async () => {
		const { siteBase } = serve();
		const { songs } = await readInputs({ siteBase }, linkTo(playlists.hits));

		expect(songs.playlists[0]?.description).toBe(
			"Today’s Hits is home to the biggest songs in pop, hip-hop, R&B and more. Here are the biggest hits anywhere and everywhere—an ever-changing snapshot of now. At the top of this week’s playlist is KAROL G with “BbY WOW”, a dancehall cut with rusowsky and Judeline from the Colombian singer’s sixth album NO ME ARREPIENTO DE SENTIR TANTO. Our editors are constantly searching for new music and updating this mix—so if you hear a song you like, add it to your library.",
		);
	});

	test("reads a playlist a person shared, trimming its name, and logs what it read", async () => {
		const { siteBase } = serve();
		const { songs, logs } = await readInputs({ siteBase }, linkTo(playlists.shared));

		expect(StrictSongDict.safeParse(songs).success).toBe(true);
		const [playlist] = songs.playlists;
		expect(playlist?.name).toBe("Kitchen Radio");
		expect(playlist).not.toHaveProperty("description");
		expect(playlist?.id).toEqual({ "apple-music": "pl.u-Zx8dQvLmRt3KpW" });
		expect(playlist?.songs.map((song) => song.title)).toEqual([
			"Never Learned To Dance",
			"Rage",
			"imissyou.",
			"Where Did I Go Wrong",
			"4runner",
		]);
		const read = lines(logs, "info");
		expect(read).toHaveLength(1);
		expect(read[0]).toContain('"Kitchen Radio"');
		expect(read[0]).toContain("5 songs");
		expect(lines(logs, "warn")).toEqual([]);
	});
});

describe("blanks", () => {
	test("leaves out what an item lacks, skips an untitled one, and warns once for the playlist", async () => {
		const route = await edited(playlists.shared, (page) => {
			Object.assign(header(page), {
				modalPresentationDescriptor: { paragraphText: " <b> </b> " },
			});
			const [first, second, third, fourth, fifth] = tracks(page);
			Object.assign(first ?? {}, { title: "  " });
			delete second?.title;
			// The display string stands in when no artist is listed one by one.
			Object.assign(third ?? {}, { subtitleLinks: [], artistName: " Maddie Zahm " });
			Object.assign(fourth ?? {}, {
				subtitleLinks: [{ title: " " }],
				artistName: "",
				tertiaryLinks: [],
				duration: "179048",
				showExplicitBadge: null,
				contentDescriptor: { kind: "musicVideo", identifiers: { storeAdamID: "1741798081" } },
			});
			Object.assign(fifth ?? {}, { title: "  4runner  ", isDisabled: true });
		});
		const { siteBase } = serve(route);
		const { songs, logs } = await readInputs({ siteBase }, linkTo(playlists.shared));

		expect(StrictSongDict.safeParse(songs).success).toBe(true);
		const [playlist] = songs.playlists;
		expect(playlist).not.toHaveProperty("description");
		expect(playlist?.songs).toEqual([
			{
				title: "imissyou.",
				artists: ["Maddie Zahm"],
				album: "Now That I've Been Honest",
				durationMs: 214_160,
				explicit: false,
				id: { "apple-music": "1683432888" },
			},
			{ title: "Where Did I Go Wrong", artists: [] },
			{
				title: "4runner",
				artists: ["Brenn!"],
				album: "4runner",
				durationMs: 265_454,
				explicit: false,
				id: { "apple-music": "1681698199" },
			},
		]);
		const warnings = lines(logs, "warn");
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain('"Kitchen Radio"');
		expect(warnings[0]).toContain("skipped 2 songs");
	});
});

describe("choosing playlists", () => {
	test("reads each playlist once, in the order given, at an address rebuilt from its link", async () => {
		const server = serve();
		const { songs } = await readInputs(
			{ siteBase: server.siteBase },
			[
				`${linkTo(playlists.shared)}?ls=1&app=music`,
				`https://music.apple.com/AU/playlist/${playlists.hits.slug}/${playlists.hits.id}/#top`,
				// The first playlist again, from another storefront.
				`http://music.apple.com/us/playlist/${playlists.shared.slug}/${playlists.shared.id}`,
				linkTo(playlists.topSongs),
			].join(", "),
		);

		expect(songs.playlists.map((playlist) => playlist.id)).toEqual([
			{ "apple-music": playlists.shared.id },
			{ "apple-music": playlists.hits.id },
			{ "apple-music": playlists.topSongs.id },
		]);
		expect(server.requests.map((r) => `${r.method} ${r.path}${r.search}`)).toEqual([
			`GET ${pagePath(playlists.shared)}`,
			`GET ${pagePath(playlists.hits)}`,
			`GET ${pagePath(playlists.topSongs)}`,
		]);
	});

	test("never has two requests in flight", async () => {
		let inFlight = 0;
		let most = 0;
		const server = serve(async () => {
			inFlight += 1;
			most = Math.max(most, inFlight);
			await Bun.sleep(5);
			inFlight -= 1;
			return undefined;
		});
		await readInputs(
			{ siteBase: server.siteBase },
			[playlists.shared, playlists.hits, playlists.topSongs]
				.map((playlist) => linkTo(playlist))
				.join(),
		);

		expect(server.requests).toHaveLength(3);
		expect(most).toBe(1);
	});

	test("says what it is, asks for HTML and sends no cookie", async () => {
		const server = serve();
		await readInputs({ siteBase: server.siteBase }, linkTo(playlists.shared));

		const [request] = server.requests;
		expect(request?.headers.get("user-agent")).toBe(
			"ultrasonics (+https://github.com/XDGFX/ultrasonics)",
		);
		expect(request?.headers.get("accept")).toBe("text/html");
		expect(request?.headers.has("cookie")).toBe(false);
	});
});

/** Answers one address with a redirect to `location`, and a cookie no later request may carry. */
const redirect =
	(from: string, location: string, status = 301): Route =>
	(request) =>
		request.path === from
			? new Response(null, {
					status,
					headers: { Location: location, "Set-Cookie": "geo=AU; Path=/" },
				})
			: undefined;

/** The address of the shared playlist under another slug, as a renamed playlist's saved link is. */
const renamed = (slug: string) => `/au/playlist/${slug}/${playlists.shared.id}`;
const renamedLink = (slug: string) => `https://music.apple.com${renamed(slug)}`;

describe("redirects", () => {
	test("follows Apple's redirect from a link with no slug to the canonical address", async () => {
		const server = serve();
		const { songs } = await readInputs(
			{ siteBase: server.siteBase },
			`https://music.apple.com/au/playlist/${playlists.shared.id}`,
		);

		expect(songs.playlists[0]?.name).toBe("Kitchen Radio");
		expect(server.requests.map((r) => r.path)).toEqual([
			`/au/playlist/${playlists.shared.id}`,
			pagePath(playlists.shared),
		]);
	});

	test.each([301, 302, 307, 308])(
		"follows a %d given as a path, carrying no cookie on",
		async (status) => {
			const server = serve(redirect(renamed("old-name"), pagePath(playlists.shared), status));
			const { songs } = await readInputs({ siteBase: server.siteBase }, renamedLink("old-name"));

			expect(songs.playlists[0]?.songs).toHaveLength(5);
			expect(server.requests.map((r) => r.path)).toEqual([
				renamed("old-name"),
				pagePath(playlists.shared),
			]);
			expect(server.requests[1]?.headers.has("cookie")).toBe(false);
		},
	);

	test("follows a second redirect", async () => {
		const server = serve(
			redirect(renamed("first"), renamed("second")),
			redirect(renamed("second"), pagePath(playlists.shared)),
		);
		const { songs } = await readInputs({ siteBase: server.siteBase }, renamedLink("first"));

		expect(songs.playlists[0]?.songs).toHaveLength(5);
		expect(server.requests).toHaveLength(3);
	});

	test("refuses a third redirect", async () => {
		const server = serve(
			redirect(renamed("first"), renamed("second")),
			redirect(renamed("second"), renamed("third")),
			redirect(renamed("third"), pagePath(playlists.shared)),
		);
		const read = readInputs({ siteBase: server.siteBase }, renamedLink("first"));

		await expect(read).rejects.toMatchObject({ code: "service-error" });
		expect(server.requests.map((r) => r.path)).toEqual([
			renamed("first"),
			renamed("second"),
			renamed("third"),
		]);
	});

	const elsewhere: [what: string, location: string, status: number][] = [
		["another origin", `https://music.example.com${pagePath(playlists.shared)}`, 301],
		["another playlist", pagePath(playlists.hits), 301],
		["a page that is no playlist's", "/au/browse", 301],
		["nowhere a URL names", "https://", 301],
		["the playlist, with a status that is no plain redirect", pagePath(playlists.shared), 303],
	];

	test.each(elsewhere)(
		"refuses a redirect to %s, without naming where",
		async (_what, location, status) => {
			const server = serve(redirect(renamed("old-name"), location, status));
			const read = readInputs({ siteBase: server.siteBase }, renamedLink("old-name"));

			const error = await read.catch((thrown: unknown) => thrown);
			expect(error).toMatchObject({ code: "service-error" });
			expect((error as Error).message).not.toContain(location);
			expect(server.requests.map((r) => r.path)).toEqual([renamed("old-name")]);
		},
	);
});

describe("a playlist that can't be passed on", () => {
	test("skips one Apple Music has no page for, with a warning naming it, and reads the rest", async () => {
		const server = serve();
		const { songs, logs } = await readInputs(
			{ siteBase: server.siteBase },
			`https://music.apple.com/nz/playlist/gone/${missingId}, ${linkTo(playlists.shared)}`,
		);

		expect(songs.playlists.map((playlist) => playlist.id)).toEqual([
			{ "apple-music": playlists.shared.id },
		]);
		const warnings = lines(logs, "warn");
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain(`playlist ${missingId}:`);
		expect(warnings[0]).toContain('"nz"');
	});

	test("skips one whose page lists no songs, with a warning, and never returns it empty", async () => {
		const server = serve(
			await edited(playlists.shared, (page) => {
				header(page).trackCount = 0;
				tracks(page).length = 0;
			}),
			// An empty playlist may have no track list at all.
			await edited(playlists.topSongs, (page) => {
				header(page).trackCount = 0;
				page.data.sections = page.data.sections.filter(
					(section) => section.itemKind !== "trackLockup",
				);
			}),
		);
		const { songs, logs } = await readInputs(
			{ siteBase: server.siteBase },
			[playlists.shared, playlists.topSongs, playlists.hits]
				.map((playlist) => linkTo(playlist))
				.join(),
		);

		expect(songs.playlists.map((playlist) => playlist.id)).toEqual([
			{ "apple-music": playlists.hits.id },
		]);
		const skipped = lines(logs, "warn");
		expect(skipped).toHaveLength(2);
		expect(skipped[0]).toContain('"Kitchen Radio"');
		expect(skipped[1]).toContain('"10 Years of Apple Music: Top Songs"');
	});
});

describe("the 300-song limit", () => {
	test("warns, naming the playlist, when the page says more songs follow", async () => {
		const { siteBase } = serve();
		const { songs, logs } = await readInputs({ siteBase }, linkTo(playlists.topSongs));

		expect(songs.playlists[0]?.songs).toHaveLength(300);
		expect(songs.playlists[0]?.songs[299]?.title).toBe("Espresso");
		const warnings = lines(logs, "warn");
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain('"10 Years of Apple Music: Top Songs"');
		expect(warnings[0]).toContain("first 300 songs");
	});

	test("warns for a short page that says more songs follow", async () => {
		const route = await edited(playlists.shared, (page) => {
			page.data.nextIntent = { $kind: "PlaylistPaginationIntent" };
		});
		const { siteBase } = serve(route);
		const { logs } = await readInputs({ siteBase }, linkTo(playlists.shared));

		const warnings = lines(logs, "warn");
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain('"Kitchen Radio"');
		expect(warnings[0]).toContain("first 5 songs");
	});

	test("warns at 300 songs though the page names no more, and not at 299", async () => {
		const full = serve(
			await edited(playlists.topSongs, (page) => {
				page.data.nextIntent = null;
			}),
		);
		const atLimit = await readInputs({ siteBase: full.siteBase }, linkTo(playlists.topSongs));
		expect(lines(atLimit.logs, "warn")).toHaveLength(1);
		await full.stop();

		const short = serve(
			await edited(playlists.topSongs, (page) => {
				page.data.nextIntent = null;
				tracks(page).pop();
			}),
		);
		const under = await readInputs({ siteBase: short.siteBase }, linkTo(playlists.topSongs));
		expect(under.songs.playlists[0]?.songs).toHaveLength(299);
		expect(lines(under.logs, "warn")).toEqual([]);
	});

	test("doesn't warn for a 100-song playlist", async () => {
		const { siteBase } = serve();
		const { logs } = await readInputs({ siteBase }, linkTo(playlists.hits));

		expect(lines(logs, "warn")).toEqual([]);
	});
});

describe("a page Apple has changed", () => {
	const savedShared = () => fixture(playlists.shared.fixture);
	const elementId = 'id="serialized-server-data"';

	const unreadable: [what: string, fault: string, body: () => Promise<string>][] = [
		[
			"has no server data element",
			layoutFault.element,
			async () => (await savedShared()).replace(elementId, 'id="server-data"'),
		],
		[
			"holds data that isn't JSON",
			layoutFault.json,
			async () => (await savedShared()).replace(`${elementId}>`, `${elementId}>{"data":[`),
		],
		[
			"holds JSON with no page in it",
			layoutFault.intent,
			async () =>
				(await savedShared()).replace(/(id="serialized-server-data">).*?(<\/script>)/s, "$1{}$2"),
		],
		[
			"is an album's page",
			layoutFault.intent,
			() =>
				editedPage(playlists.shared.fixture, (page) => {
					page.intent.$kind = "AlbumDetailPageIntent";
				}),
		],
		[
			"is another playlist's page",
			layoutFault.playlist,
			() =>
				editedPage(playlists.shared.fixture, (page) => {
					page.intent.contentDescriptor.identifiers.storeAdamID = playlists.hits.id;
				}),
		],
		[
			"has no header",
			layoutFault.header,
			() =>
				editedPage(playlists.shared.fixture, (page) => {
					page.data.sections = page.data.sections.filter(
						(section) => section.itemKind !== "containerDetailHeaderLockup",
					);
				}),
		],
		[
			"has a header with a blank title",
			layoutFault.title,
			() =>
				editedPage(playlists.shared.fixture, (page) => {
					header(page).title = "  ";
				}),
		],
		[
			"lists only items without a title",
			layoutFault.songs,
			() =>
				editedPage(playlists.shared.fixture, (page) => {
					for (const track of tracks(page)) delete track.title;
				}),
		],
		[
			"counts songs but lists none",
			layoutFault.songs,
			() =>
				editedPage(playlists.shared.fixture, (page) => {
					tracks(page).length = 0;
				}),
		],
	];

	test.each(unreadable)("fails the run when the page %s", async (_what, fault, body) => {
		const server = serve(pageRoute(playlists.shared, await body()));
		const read = readInputs(
			{ siteBase: server.siteBase },
			`${linkTo(playlists.shared)}, ${linkTo(playlists.hits)}`,
		);

		const error = await read.catch((thrown: unknown) => thrown);
		expect(error).toMatchObject({ code: "layout" });
		expect((error as Error).message).toContain(`playlist ${playlists.shared.id}`);
		expect((error as Error).message).toContain(fault);
		// The run stops there: a page that no longer parses will fail every playlist.
		expect(server.requests).toHaveLength(1);
	});

	test.each([
		['<script id=serialized-server-data type="application/json">'],
		["<SCRIPT type='application/json' id='serialized-server-data' data-n=1>"],
	])("still reads the element written as %s", async (tag) => {
		const body = (await savedShared()).replace(
			`<script type="application/json" ${elementId}>`,
			tag,
		);
		const { siteBase } = serve(pageRoute(playlists.shared, body));
		const { songs } = await readInputs({ siteBase }, linkTo(playlists.shared));

		expect(songs.playlists[0]?.songs).toHaveLength(5);
	});
});

describe("failures", () => {
	test("throws on a status that is neither 200 nor 404, without quoting the page", async () => {
		// A body that would otherwise read, so only the status can fail it.
		const server = serve(pageRoute(playlists.shared, await fixture(playlists.shared.fixture), 500));
		const read = readInputs({ siteBase: server.siteBase }, linkTo(playlists.shared));

		const error = await read.catch((thrown: unknown) => thrown);
		expect(error).toMatchObject({ code: "service-error" });
		expect((error as Error).message).toContain("500");
		expect((error as Error).message).not.toContain("Kitchen Radio");
	});

	test("throws once a page passes the size cap", async () => {
		// The saved page, padded past the cap, so only its size can fail it.
		const padded = (await fixture(playlists.shared.fixture)) + " ".repeat(maxPageBytes);
		const server = serve(pageRoute(playlists.shared, padded));
		const read = readInputs({ siteBase: server.siteBase }, linkTo(playlists.shared));

		await expect(read).rejects.toMatchObject({ code: "service-error" });
	});

	test("throws when Apple Music can't be reached", async () => {
		const read = readInputs({ siteBase: await unreachableSiteBase() }, linkTo(playlists.shared));

		await expect(read).rejects.toMatchObject({ code: "unreachable" });
	});

	test("throws when a page stops arriving", async () => {
		const stalled = new ReadableStream<Uint8Array>({
			start: (controller) => controller.enqueue(new TextEncoder().encode("<!DOCTYPE html>")),
		});
		const server = serve(() => new Response(stalled));
		const read = readInputs({ siteBase: server.siteBase, timeoutMs: 50 }, linkTo(playlists.shared));

		await expect(read).rejects.toMatchObject({ code: "unreachable" });
	});
});

describe("settings", () => {
	const issuesOf = (playlistLinks: string) =>
		createAppleMusicPlugin({ siteBase: "http://127.0.0.1:1" }).instanceSettings.inputs.safeParse({
			playlists: playlistLinks,
		}).error?.issues ?? [];

	const refused: [what: string, entry: string, saying: string][] = [
		[
			"an album link",
			"https://music.apple.com/au/album/the-art-of-loving/1817609257",
			refusal.album,
		],
		[
			"a song link",
			"https://music.apple.com/au/song/so-easy-to-fall-in-love/1817609507",
			refusal.song,
		],
		[
			"a song's link on its album",
			"https://music.apple.com/au/album/so-easy-to-fall-in-love/1817609257?i=1817609507",
			refusal.song,
		],
		[
			"a library link",
			"https://music.apple.com/library/playlist/p.V7VYlrRT4oEOzK",
			refusal.library,
		],
		[
			"a library playlist's id on a storefront",
			"https://music.apple.com/au/playlist/p.V7VYlrRT4oEOzK",
			refusal.library,
		],
		["a bare id", playlists.hits.id, refusal.other],
		[
			"a link with no storefront",
			`https://music.apple.com/playlist/${playlists.hits.slug}/${playlists.hits.id}`,
			refusal.other,
		],
		[
			"the embed host",
			`https://embed.music.apple.com/au/playlist/${playlists.hits.slug}/${playlists.hits.id}`,
			refusal.other,
		],
		[
			"an iTunes link",
			"https://itunes.apple.com/au/playlist/todays-hits/idpl.f4d106fed2bd",
			refusal.other,
		],
		["a link with no scheme", `music.apple.com/au/playlist/${playlists.hits.id}`, refusal.other],
		[
			"a slug that climbs out of the path",
			`https://music.apple.com/au/playlist/%2e%2e/${playlists.hits.id}`,
			refusal.other,
		],
		[
			"a slug of two dots",
			`https://music.apple.com/au/playlist/../${playlists.hits.id}`,
			refusal.other,
		],
		[
			"a slug of one dot",
			`https://music.apple.com/au/playlist/./${playlists.hits.id}`,
			refusal.other,
		],
		[
			"another service's link",
			"https://open.spotify.com/playlist/37i9dQZF1DWZeKCadgRdKQ",
			refusal.other,
		],
	];

	test.each(refused)("refuses %s, saying what it is", (_what, entry, saying) => {
		const issues = issuesOf(`${linkTo(playlists.shared)}, ${entry}`);
		expect(issues).toHaveLength(1);
		expect(issues[0]?.path).toEqual(["playlists"]);
		expect(issues[0]?.message).toContain(saying);
		expect(issues[0]?.message).toContain(`"${entry}"`);
	});

	test("refuses a blank value, and a list of nothing but commas", () => {
		for (const blank of ["   ", " , ,"]) {
			const issues = issuesOf(blank);
			expect(issues.map((issue) => issue.path)).toEqual([["playlists"]]);
			expect(issues[0]?.message).toBe(refusal.blank);
		}
	});
});

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { type FakeGitHub, release, startFakeGitHub } from "../test/fake-github-releases.ts";
import recorded from "../test/fixtures/github-releases.json" with { type: "json" };
import {
	ErrorBody,
	InstanceInfo,
	IssuesBody,
	UPDATE_CHECK_FIXED,
	UpdateCheckResult,
	UpdateCheckSetting,
	UpdateInstallResult,
	UpdateProgress,
} from "./api.ts";
import { AuthSource } from "./configuration.ts";
import { operatorSettings, type UpdateCheckRecord } from "./operator-settings.ts";
import type { InstallableRelease, SelfUpdater } from "./self-updater.ts";
import { bodyOf, eventually, type TestAppOptions, useTestApp } from "./test-support.ts";
import {
	type GitHubRelease,
	isSelfHosted,
	nextAttemptDelay,
	offeredRelease,
	RELEASES_URL,
} from "./update-check.ts";
import { DEV_VERSION } from "./version.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOW = Date.UTC(2026, 11, 6, 12);

const offered = (running: string, releases: GitHubRelease[], now = NOW) =>
	offeredRelease(running, releases, now).latest?.version;
const offer = (running: string, releases: GitHubRelease[], now = NOW) =>
	offeredRelease(running, releases, now).latest;

describe("which release is offered", () => {
	const beta = { prerelease: true };

	// Decision 25's table (spec #287), row for row.
	test.each([
		["2.0.0-beta.3", [release("v2.0.0-beta.4", beta)], "2.0.0-beta.4"],
		["2.0.0-beta.3", [release("v2.0.0-beta.4", beta), release("v2.0.0")], "2.0.0"],
		["2.0.0-beta.3", [release("v2.0.0"), release("v2.1.0-beta.1", beta)], "2.1.0-beta.1"],
		["2.0.0", [release("v2.0.1"), release("v2.1.0-beta.1", beta)], "2.0.1"],
		["2.0.0", [release("v2.1.0", beta)], undefined],
		["2.0.1", [release("v2.0.1"), release("v1.1.0")], undefined],
	])("an install running %s, given %#, is offered %s", (running, releases, expected) => {
		expect(offered(running, releases)).toBe(expected);
	});

	test("a stable install is not offered a beta tag that GitHub does not flag as a pre-release", () => {
		expect(offered("2.0.0", [release("v2.1.0-beta.1")])).toBeUndefined();
	});

	test("a tag is a version with or without its v", () => {
		expect(offer("2.0.0", [release("2.0.1")])).toMatchObject({
			version: "2.0.1",
			tag: "2.0.1",
		});
		expect(offer("2.0.0", [release("v2.0.1")])).toMatchObject({
			version: "2.0.1",
			tag: "v2.0.1",
		});
	});

	test("a tag that is not a version is skipped", () => {
		expect(offered("2.0.0", [release("nightly"), release("v3"), release("v2.0.1")])).toBe("2.0.1");
	});

	test("a draft is skipped", () => {
		expect(offered("2.0.0", [release("v2.0.2", { draft: true }), release("v2.0.1")])).toBe("2.0.1");
	});

	test("pre-release numbers order as numbers, so beta.10 follows beta.2", () => {
		const betas = [release("v2.0.0-beta.2", beta), release("v2.0.0-beta.10", beta)];
		expect(offered("2.0.0-beta.1", betas)).toBe("2.0.0-beta.10");
		expect(offered("2.0.0-beta.10", betas)).toBeUndefined();
	});

	test("a release is offered once it has been published for an hour", () => {
		const publishedAt = Date.parse("2026-12-06T10:00:00Z");
		const releases = [release("v2.0.1", { published_at: "2026-12-06T10:00:00Z" })];
		expect(offered("2.0.0", releases, publishedAt + 59 * MINUTE)).toBeUndefined();
		expect(offer("2.0.0", releases, publishedAt + 61 * MINUTE)).toEqual({
			version: "2.0.1",
			tag: "v2.0.1",
			publishedAt,
		});
	});

	test("a release GitHub gives no time for is offered, with no time", () => {
		expect(offer("2.0.0", [release("v2.0.1", { published_at: null })])).toEqual({
			version: "2.0.1",
			tag: "v2.0.1",
			publishedAt: null,
		});
	});

	test("while the newest release settles, the one before it is offered", () => {
		const releases = [
			release("v2.0.2", { published_at: "2026-12-06T11:30:00Z" }),
			release("v2.0.1"),
		];
		expect(offered("2.0.0", releases)).toBe("2.0.1");
	});

	test("a newer release still settling says when to look again", () => {
		const releases = [
			release("v2.0.3", { published_at: "2026-12-06T11:40:00Z" }),
			release("v2.0.2", { published_at: "2026-12-06T11:30:00Z" }),
			release("v2.0.1"),
		];
		expect(offeredRelease("2.0.0", releases, NOW).recheckAt).toBe(
			Date.parse("2026-12-06T12:30:00Z"),
		);
		// Nor for one older than the release on offer, or one this channel isn't offered.
		expect(
			offeredRelease(
				"2.0.0",
				[release("v2.0.2"), release("v2.0.1", { published_at: "2026-12-06T11:30:00Z" })],
				NOW,
			).recheckAt,
		).toBeUndefined();
		expect(
			offeredRelease(
				"2.0.0",
				[release("v2.1.0-beta.1", { published_at: "2026-12-06T11:30:00Z" })],
				NOW,
			).recheckAt,
		).toBeUndefined();
	});

	test("nothing is offered from an empty list, or from v1's releases as recorded", () => {
		expect(offered("2.0.0", [])).toBeUndefined();
		expect(offered("2.0.0", recorded)).toBeUndefined();
		expect(offered("2.0.0-beta.1", recorded)).toBeUndefined();
	});
});

describe("when the next attempt is due", () => {
	const attempted = (ago: number, runningVersion = "2.0.0") => ({
		runningVersion,
		attemptedAt: NOW - ago,
		latest: null,
	});
	const delay = (record: UpdateCheckRecord | undefined, random: number) =>
		nextAttemptDelay(record, "2.0.0", NOW, () => random);

	test.each([
		["no record exists", undefined],
		["the record was made by another running version", attempted(HOUR, "2.0.0-beta.4")],
		["the last attempt was 25 hours ago", attempted(25 * HOUR)],
		["the recorded time is in the future", attempted(-3 * HOUR)],
	])("when %s, the first attempt is 1 to 10 minutes away", (_, record) => {
		expect(delay(record, 0)).toBe(MINUTE);
		expect(delay(record, 0.5)).toBe(5.5 * MINUTE);
		expect(delay(record, 0.999)).toBeLessThan(10 * MINUTE);
	});

	test("an attempt 23 hours ago puts the next one 24 to 25 hours after it", () => {
		expect(delay(attempted(23 * HOUR), 0)).toBe(HOUR);
		expect(delay(attempted(23 * HOUR), 0.5)).toBe(1.5 * HOUR);
		expect(delay(attempted(23 * HOUR), 0.999)).toBeLessThan(2 * HOUR);
	});

	test("after an attempt, the next is 24 hours plus up to 60 minutes later", () => {
		expect(delay(attempted(0), 0)).toBe(24 * HOUR);
		expect(delay(attempted(0), 0.5)).toBe(24.5 * HOUR);
		expect(delay(attempted(0), 0.999)).toBeLessThan(25 * HOUR);
	});

	test("a newer release that was settling brings the next attempt to when it has settled", () => {
		const settling = { ...attempted(HOUR), recheckAt: NOW + 20 * MINUTE };
		expect(delay(settling, 0)).toBe(20 * MINUTE);
		expect(delay(settling, 0.999)).toBeLessThan(30 * MINUTE);
		// Settled while the install was down: soon after it starts again.
		expect(delay({ ...settling, recheckAt: NOW - HOUR }, 0)).toBe(0);
	});
});

describe("which installs check", () => {
	test("a self-hosted source checks and the hosted one never does", () => {
		expect(AuthSource.options.map((source) => [source, isSelfHosted(source)])).toEqual([
			["bootstrapped", true],
			["proxy", true],
			["oauth", false],
		]);
	});
});

describe("the update check", () => {
	const testApp = useTestApp();
	let fake: FakeGitHub;
	beforeEach(() => {
		fake = startFakeGitHub(RELEASES_URL);
	});
	afterEach(() => fake.stop());

	/** A stamped self-hosted install whose checker asks the fake, at a clock the test moves. */
	async function install(version = "2.0.0", options: TestAppOptions = {}) {
		const app = await testApp({
			version,
			...options,
			updateCheck: { releasesUrl: fake.releasesUrl, ...options.updateCheck },
		});
		app.clock.now = NOW;
		const instance = async () => bodyOf(await app.call("GET", "/api/instance"), InstanceInfo);
		const dismiss = (body: unknown, headers?: Record<string, string>) =>
			app.call("POST", "/api/instance/update/dismiss", body, headers);
		return { ...app, instance, dismiss, operator: operatorSettings(app.db) };
	}

	/** The same, for an install that checks. */
	async function checkingInstall(version = "2.0.0", options: TestAppOptions = {}) {
		const app = await install(version, options);
		if (!app.updateChecker) throw new Error(`the install running ${version} has no checker`);
		return { ...app, checker: app.updateChecker };
	}

	test("asks GitHub's public release list, and sends nothing about the install", async () => {
		const running = "2.4.6-beta.8";
		const { checker, mine, theirs } = await checkingInstall(running);

		await checker.check();

		expect(new URL(RELEASES_URL).origin).toBe("https://api.github.com");
		expect(fake.requests).toHaveLength(1);
		const [request] = fake.requests;
		expect(request?.method).toBe("GET");
		expect(request?.path).toBe("/repos/XDGFX/ultrasonics/releases?per_page=30");
		// The three the check sets and the three Bun's `fetch` adds to any request: so no
		// `Authorization`, no `Cookie`, and nothing a later change slips in.
		expect(Object.keys(request?.headers ?? {}).sort()).toEqual([
			"accept",
			"accept-encoding",
			"connection",
			"host",
			"user-agent",
			"x-github-api-version",
		]);
		expect(request?.headers).toMatchObject({
			accept: "application/vnd.github+json",
			"user-agent": "ultrasonics-update-check",
			"x-github-api-version": "2022-11-28",
		});
		expect(request?.body).toBe("");
		const sent = JSON.stringify(request);
		for (const identifying of [running, mine, theirs]) expect(sent).not.toContain(identifying);
	});

	test("reports a newer release with its notes link, and logs it once", async () => {
		const { checker, instance, logger } = await checkingInstall("2.0.0");
		expect(await instance()).toMatchObject({ version: "2.0.0", updateCheck: true, update: null });
		fake.releases = [release("v2.0.1", { published_at: "2026-11-20T08:30:00Z" }), ...recorded];

		await checker.check();
		await checker.check();

		const url = "https://github.com/XDGFX/ultrasonics/releases/tag/v2.0.1";
		expect((await instance()).update).toEqual({
			version: "2.0.1",
			url,
			publishedAt: Date.parse("2026-11-20T08:30:00Z"),
		});
		const announced = logger.lines.filter((line) => line.includes(url));
		expect(announced).toHaveLength(1);
		expect(announced[0]).toStartWith("info: ");
		// Both versions, beside the link that already names the new one.
		const beforeTheLink = announced[0]?.replace(url, "");
		expect(beforeTheLink).toContain("2.0.1");
		expect(beforeTheLink).toContain("2.0.0");
	});

	test("the notes link comes from the tag, never from the answer", async () => {
		const { checker, instance } = await checkingInstall("2.0.0");
		fake.releases = [release("v2.0.1", { html_url: "https://example.com/not-the-notes" })];
		await checker.check();
		expect((await instance()).update?.url).toBe(
			"https://github.com/XDGFX/ultrasonics/releases/tag/v2.0.1",
		);
	});

	test("a release that stops being listed stops being reported", async () => {
		const { checker, instance } = await checkingInstall("2.0.0");
		fake.releases = [release("v2.0.1")];
		await checker.check();
		fake.releases = recorded;
		await checker.check();
		expect((await instance()).update).toBeNull();
	});

	test("follows a redirect, as GitHub answers for a renamed repository", async () => {
		const { checker, instance } = await checkingInstall("2.0.0");
		fake.answer = (request) =>
			request.path.startsWith("/repositories/1/")
				? Response.json([release("v2.0.1")])
				: Response.redirect(
						new URL("/repositories/1/releases?per_page=30", fake.releasesUrl).href,
						301,
					);
		await checker.check();
		expect((await instance()).update?.version).toBe("2.0.1");
	});

	describe("updating in the app (ADR-0047)", () => {
		const calls: InstallableRelease[] = [];
		const selfUpdater: SelfUpdater = {
			install: async (release) => {
				calls.push(release);
				return { ok: true };
			},
			progress: () => ({ received: 512, total: 2048 }),
		};
		beforeEach(() => {
			calls.length = 0;
		});
		const installRequest = (app: Awaited<ReturnType<typeof install>>, version: string) =>
			app.call("POST", "/api/instance/update/install", { version });

		test("says how each kind of install updates", async () => {
			expect((await (await install("2.0.0", { selfUpdater })).instance()).updates).toBe("in-app");
			expect((await (await install("2.0.0", { docker: true })).instance()).updates).toBe("docker");
			expect((await (await install("2.0.0")).instance()).updates).toBeNull();
		});

		test("isn't offered by a build that can't replace itself", async () => {
			const app = await install("2.0.0");
			expect((await installRequest(app, "2.0.1")).status).toBe(404);
			expect((await app.call("GET", "/api/instance/update/progress")).status).toBe(404);
		});

		test("reports how far the download has got", async () => {
			const app = await install("2.0.0", { selfUpdater });
			const response = await app.call("GET", "/api/instance/update/progress");
			expect(await bodyOf(response, UpdateProgress)).toEqual({ received: 512, total: 2048 });
		});

		test("installs the release the check stored, by its tag", async () => {
			const app = await checkingInstall("2.0.0", { selfUpdater });
			fake.releases = [release("v2.0.1"), ...recorded];
			await app.checker.check();

			const response = await installRequest(app, "2.0.1");
			expect(await bodyOf(response, UpdateInstallResult)).toEqual({ ok: true });
			expect(calls).toEqual([{ version: "2.0.1", tag: "v2.0.1" }]);
		});

		test("refuses a version other than the one on offer, and installs nothing", async () => {
			const app = await checkingInstall("2.0.0", { selfUpdater });
			fake.releases = [release("v2.0.1"), ...recorded];
			await app.checker.check();

			const result = await bodyOf(await installRequest(app, "2.0.2"), UpdateInstallResult);
			expect(result.ok).toBe(false);
			expect(calls).toEqual([]);
		});
	});

	test("dismissing hides that version and older ones, and a newer release shows again", async () => {
		const { checker, instance, dismiss } = await checkingInstall("2.0.0");
		fake.releases = [release("v2.0.1")];
		await checker.check();

		const dismissed = await dismiss({ version: "2.0.1" });
		expect(dismissed.status).toBe(204);
		expect((await instance()).update).toBeNull();

		fake.releases = [release("v2.0.2"), release("v2.0.1")];
		await checker.check();
		expect((await instance()).update?.version).toBe("2.0.2");

		// A tag names the same version as its number.
		await dismiss({ version: "v2.0.2" });
		expect((await instance()).update).toBeNull();
	});

	test("dismissing a version older than the dismissed one changes nothing", async () => {
		const { checker, instance, dismiss } = await checkingInstall("2.0.0");
		fake.releases = [release("v2.0.2"), release("v2.0.1")];
		await checker.check();
		await dismiss({ version: "2.0.2" });

		// As a tab left open on the older notice sends.
		const stale = await dismiss({ version: "2.0.1" });

		expect(stale.status).toBe(204);
		expect((await instance()).update).toBeNull();
	});

	test("an older dismissal sent alongside a newer one changes nothing", async () => {
		const { checker, instance, dismiss } = await checkingInstall("2.0.0");
		fake.releases = [release("v2.0.2"), release("v2.0.1")];
		await checker.check();

		await Promise.all([dismiss({ version: "2.0.2" }), dismiss({ version: "2.0.1" })]);

		expect((await instance()).update).toBeNull();
	});

	test("checks asked for together are one attempt", async () => {
		const { checker } = await checkingInstall("2.0.0");
		await Promise.all([checker.check(), checker.check()]);
		expect(fake.requests).toHaveLength(1);
	});

	test("a dismissal that names no version is refused, and so is one another site could send", async () => {
		const { checker, instance, dismiss } = await checkingInstall("2.0.0");
		fake.releases = [release("v2.0.1")];
		await checker.check();

		for (const body of [{ version: "latest" }, { version: "2.0" }, {}]) {
			const response = await dismiss(body);
			expect(response.status).toBe(422);
			expect((await bodyOf(response, IssuesBody)).issues[0]?.path).toEqual(["version"]);
		}
		const crossSite = await dismiss({ version: "2.0.1" }, { "Content-Type": "text/plain" });
		expect(crossSite.status).toBe(415);
		expect((await instance()).update?.version).toBe("2.0.1");
	});

	test("a record made by another running version is ignored", async () => {
		const { instance, operator } = await checkingInstall("2.0.0");
		await operator.recordUpdateCheck({
			runningVersion: "2.0.0-beta.4",
			attemptedAt: NOW - HOUR,
			latest: { version: "2.0.1", tag: "v2.0.1", publishedAt: null },
		});
		expect((await instance()).update).toBeNull();
	});

	test("stores the attempt's time before GitHub answers", async () => {
		const { checker, operator } = await checkingInstall("2.0.0");
		const answer = fake.hold();
		const checking = checker.check();
		await eventually(() => expect(fake.requests).toHaveLength(1));

		expect(await operator.updateCheckRecord()).toEqual({
			runningVersion: "2.0.0",
			attemptedAt: NOW,
			latest: null,
		});

		answer();
		await checking;
	});

	/** A status other than 200 on a list naming a newer release, so only the status can refuse it. */
	const answering = (status: number) => (fake: FakeGitHub) => {
		fake.answer = () => Response.json([release("v2.0.2")], { status });
	};
	const failures: [string, { timeoutMs?: number; fail(fake: FakeGitHub): unknown }][] = [
		["answers 500", { fail: answering(500) }],
		["answers 403, as for a spent rate limit", { fail: answering(403) }],
		["answers 429", { fail: answering(429) }],
		["answers 206", { fail: answering(206) }],
		[
			"answers something that is not JSON",
			{ fail: (fake) => (fake.answer = () => new Response("<html>a captive portal</html>")) },
		],
		["answers JSON of the wrong shape", { fail: (fake) => (fake.releases = { message: "Moved" }) }],
		[
			"lists a release without its fields",
			{ fail: (fake) => (fake.releases = [{ tag_name: "v2.0.2" }]) },
		],
		["does not answer before the timeout", { timeoutMs: 250, fail: (fake) => fake.hold() }],
		["is not listening", { fail: (fake) => fake.stop() }],
	];

	test.each(failures)(
		"when GitHub %s, the check is silent and keeps what it knew",
		async (_, failure) => {
			const { checker, instance, logger, operator, clock } = await checkingInstall("2.0.0", {
				updateCheck: failure.timeoutMs === undefined ? {} : { timeoutMs: failure.timeoutMs },
			});
			fake.releases = [release("v2.0.1")];
			await checker.check();
			const before = logger.lines.length;
			await failure.fail(fake);
			clock.now = NOW + 25 * HOUR;

			await checker.check();

			const logged = logger.lines.slice(before);
			expect(logged).toHaveLength(1);
			expect(logged[0]).toStartWith("debug: ");
			expect((await instance()).update?.version).toBe("2.0.1");
			// The failed attempt still counts as the day's one.
			expect((await operator.updateCheckRecord())?.attemptedAt).toBe(NOW + 25 * HOUR);
		},
	);

	test("the scheduler's tick never makes the request", async () => {
		const { scheduler } = await checkingInstall("2.0.0");
		await scheduler.tick();
		expect(fake.requests).toHaveLength(0);
	});

	describe("the switch and check now (ADR-0046)", () => {
		const setting = async (app: Awaited<ReturnType<typeof install>>) =>
			bodyOf(await app.call("GET", "/api/instance/update-check"), UpdateCheckSetting);
		const turn = (app: Awaited<ReturnType<typeof install>>, on: boolean) =>
			app.call("PUT", "/api/instance/update-check", { on });
		const checkNow = async (app: Awaited<ReturnType<typeof install>>) =>
			bodyOf(await app.call("POST", "/api/instance/update/check"), UpdateCheckResult);

		test("is on until someone turns it off, and the choice is kept", async () => {
			const app = await install("2.0.0");
			expect(await setting(app)).toEqual({ on: true, fixed: false });

			expect(await bodyOf(await turn(app, false), UpdateCheckSetting)).toEqual({
				on: false,
				fixed: false,
			});
			expect(await setting(app)).toEqual({ on: false, fixed: false });
			expect((await app.instance()).updateCheck).toBe(false);
			expect(await app.operator.dailyUpdateCheck()).toBe(false);
		});

		test("UPDATE_CHECK sets it, and a change to it is refused", async () => {
			const app = await install("2.0.0", { updateCheckSetting: false });
			expect(await setting(app)).toEqual({ on: false, fixed: true });

			const refused = await turn(app, true);
			expect(refused.status).toBe(422);
			expect((await bodyOf(refused, IssuesBody)).issues[0]?.message).toBe(UPDATE_CHECK_FIXED);
			expect(await app.operator.dailyUpdateCheck()).toBeUndefined();
			// Saving what it already is succeeds, as for network access.
			expect((await turn(app, false)).status).toBe(200);
		});

		test("check now asks at once and says what it found, dismissed or not", async () => {
			const app = await install("2.0.0");
			fake.releases = [release("v2.0.1")];
			await app.dismiss({ version: "2.0.1" });

			expect(await checkNow(app)).toEqual({
				ok: true,
				update: {
					version: "2.0.1",
					url: "https://github.com/XDGFX/ultrasonics/releases/tag/v2.0.1",
					publishedAt: Date.parse("2026-11-01T10:00:00Z"),
				},
			});
			expect(fake.requests).toHaveLength(1);
		});

		test("check now says when the install is up to date, and when GitHub didn't answer", async () => {
			const app = await install("2.0.0");
			fake.releases = [];
			expect(await checkNow(app)).toEqual({ ok: true, update: null });

			fake.answer = () => new Response("", { status: 500 });
			const failed = await checkNow(app);
			expect(failed.ok).toBe(false);
			if (!failed.ok) expect(failed.message).toContain("500");
		});

		test("check now works with the daily check off, and its find is reported", async () => {
			const app = await install("2.0.0", { updateCheckSetting: false });
			fake.releases = [release("v2.0.1")];
			expect((await checkNow(app)).ok).toBe(true);
			expect(await app.instance()).toMatchObject({
				updateCheck: false,
				update: { version: "2.0.1" },
			});
		});

		test("with the daily check off, its timer asks nothing, and asks again once it's on", async () => {
			const app = await install("2.0.0", {
				updateCheck: { delays: { firstMinMs: 5, firstMaxMs: 5, intervalMs: HOUR, jitterMs: 0 } },
			});
			fake.releases = [release("v2.0.1")];
			await turn(app, false);
			app.updateChecker?.start();
			await Bun.sleep(50);
			expect(fake.requests).toHaveLength(0);

			await turn(app, true);
			await eventually(() => expect(fake.requests).toHaveLength(1));
			await app.updateChecker?.stop();
		});

		test("isn't offered by a build that can't check", async () => {
			const app = await install(DEV_VERSION);
			expect(await (await app.call("GET", "/api/instance/update-check")).json()).toBeNull();
			expect((await turn(app, false)).status).toBe(404);
			expect((await app.call("POST", "/api/instance/update/check")).status).toBe(404);
		});
	});

	test("a build that carries no version neither checks nor reports", async () => {
		const version = DEV_VERSION;
		const { updateChecker, instance, dismiss, operator } = await install(version);
		// What an earlier boot, with the check on, could have left behind.
		await operator.recordUpdateCheck({
			runningVersion: version,
			attemptedAt: NOW - HOUR,
			latest: { version: "2.0.1", tag: "v2.0.1", publishedAt: null },
		});

		expect(updateChecker).toBeUndefined();
		expect(await instance()).toMatchObject({ updateCheck: false, update: null });
		const response = await dismiss({ version: "2.0.1" });
		expect(response.status).toBe(404);
		await bodyOf(response, ErrorBody);
		expect(await operator.dismissedUpdate()).toBeUndefined();
		expect(fake.requests).toHaveLength(0);
	});
});

import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEV_VERSION } from "../packages/server/src/version.ts";

describe("the desktop-version command", () => {
	const scratch = mkdtempSync(join(tmpdir(), "ultrasonics-desktop-version-"));
	afterAll(() => rmSync(scratch, { recursive: true, force: true }));
	let runs = 0;

	const run = (eventName: string, event: unknown) => {
		const eventPath = join(scratch, `event-${runs}.json`);
		const outputPath = join(scratch, `output-${runs++}`);
		writeFileSync(eventPath, JSON.stringify(event));
		writeFileSync(outputPath, "");
		const child = Bun.spawnSync([process.execPath, join(import.meta.dir, "desktop-version.ts")], {
			env: {
				...process.env,
				GITHUB_EVENT_NAME: eventName,
				GITHUB_EVENT_PATH: eventPath,
				GITHUB_OUTPUT: outputPath,
			},
		});
		return {
			exitCode: child.exitCode,
			stderr: child.stderr.toString(),
			output: readFileSync(outputPath, "utf8"),
		};
	};

	const published = (tagName: string, prerelease: boolean) => ({
		action: "published",
		release: { tag_name: tagName, prerelease },
	});

	test("leaves a build that is not for a release unstamped", () => {
		for (const eventName of ["pull_request", "push"]) {
			expect(run(eventName, { ref: "refs/heads/revival" })).toMatchObject({
				exitCode: 0,
				output: `version=${DEV_VERSION}\nstamped=false\n`,
			});
		}
	});

	test("stamps a 2.x release's files with its version, beta or full", () => {
		expect(run("release", published("v2.0.0-beta.4", true))).toMatchObject({
			exitCode: 0,
			output: "version=2.0.0-beta.4\nstamped=true\n",
		});
		expect(run("release", published("v2.1.0", false))).toMatchObject({
			exitCode: 0,
			output: "version=2.1.0\nstamped=true\n",
		});
	});

	test("refuses a 1.x release, naming the rule, so nothing is built or attached", () => {
		const result = run("release", published("v1.1.1", false));
		expect(result).toMatchObject({ exitCode: 1, output: "" });
		expect(result.stderr).toContain("::error title=No desktop files (major-below-2)::");
	});
});

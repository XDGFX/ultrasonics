import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runningVersion } from "../packages/server/src/version.ts";
import { composeImageTags, imageTags, type Release } from "./image-tags.ts";

/** A beta that may be published; each test changes what it is about. */
const beta: Release = {
	tagName: "v2.0.0-beta.1",
	prerelease: true,
	branches: ["revival"],
	composeImageTags: ["beta", "beta"],
};

/** A full release that may be published. */
const full: Release = {
	tagName: "v2.0.0",
	prerelease: false,
	branches: ["master"],
	composeImageTags: ["2", "2"],
};

const refusedBy = (release: Release) => {
	const verdict = imageTags(release);
	return verdict.kind === "refuse" ? verdict.rule : verdict;
};

describe("imageTags", () => {
	describe("a pre-release tagged vX.Y.Z-beta.N", () => {
		test("on revival is published as its version and `beta`", () => {
			expect(imageTags(beta)).toEqual({
				kind: "publish",
				version: "2.0.0-beta.1",
				tags: ["2.0.0-beta.1", "beta"],
			});
		});

		test("on master alone is published the same way", () => {
			expect(imageTags({ ...beta, branches: ["master"] })).toEqual({
				kind: "publish",
				version: "2.0.0-beta.1",
				tags: ["2.0.0-beta.1", "beta"],
			});
		});

		test("of a later version carries every part of that version", () => {
			expect(imageTags({ ...beta, tagName: "v3.10.4-beta.12" })).toEqual({
				kind: "publish",
				version: "3.10.4-beta.12",
				tags: ["3.10.4-beta.12", "beta"],
			});
		});

		test("is refused on a commit in neither revival nor master", () => {
			expect(refusedBy({ ...beta, branches: [] })).toBe("beta-outside-trunk");
			expect(refusedBy({ ...beta, branches: ["worktree-issue-278", "revival-old"] })).toBe(
				"beta-outside-trunk",
			);
		});

		test("is refused when published as a full release", () => {
			expect(refusedBy({ ...beta, prerelease: false })).toBe("flag-disagrees");
		});
	});

	describe("a full release tagged vX.Y.Z", () => {
		test("on master is published as its version, minor, major and `latest`, and not `beta`", () => {
			expect(imageTags(full)).toEqual({
				kind: "publish",
				version: "2.0.0",
				tags: ["2.0.0", "2.0", "2", "latest"],
			});
		});

		test("of a later version moves that version's minor and major", () => {
			expect(
				imageTags({
					...full,
					tagName: "v3.10.4",
					branches: ["revival", "master"],
					composeImageTags: ["3"],
				}),
			).toEqual({
				kind: "publish",
				version: "3.10.4",
				tags: ["3.10.4", "3.10", "3", "latest"],
			});
		});

		test("is published when the compose files name no tag of the image", () => {
			expect(imageTags({ ...full, composeImageTags: [] }).kind).toBe("publish");
		});

		test("is refused on a commit that is in revival but not in master", () => {
			expect(refusedBy({ ...full, branches: ["revival"] })).toBe("full-release-outside-master");
			expect(refusedBy({ ...full, branches: ["revival", "master-next"] })).toBe(
				"full-release-outside-master",
			);
		});

		test("is refused when published as a pre-release", () => {
			expect(refusedBy({ ...full, prerelease: true })).toBe("flag-disagrees");
		});

		test("is refused while a compose file names any tag but the release's major version", () => {
			expect(refusedBy({ ...full, composeImageTags: ["beta", "beta"] })).toBe("compose-tag");
			expect(refusedBy({ ...full, composeImageTags: ["2", "beta"] })).toBe("compose-tag");
			expect(refusedBy({ ...full, composeImageTags: ["latest"] })).toBe("compose-tag");
			expect(refusedBy({ ...full, tagName: "v3.0.0", composeImageTags: ["2"] })).toBe(
				"compose-tag",
			);
		});
	});

	test("a tag below version 2 is refused, whatever kind of release it is", () => {
		expect(refusedBy({ ...full, tagName: "v1.1.1", composeImageTags: [] })).toBe("major-below-2");
		expect(refusedBy({ ...beta, tagName: "v1.2.0-beta.1" })).toBe("major-below-2");
		expect(refusedBy({ ...full, tagName: "v0.9.0", composeImageTags: [] })).toBe("major-below-2");
	});

	test.each([
		"v2.0.0-rc.1",
		"v2.0.0-alpha.1",
		"v2.0.0-beta",
		"v2.0.0-beta.1.2",
		"v2.0.0-beta.x",
		"v2.0.0+build.5",
		"v2.0",
		"v2",
		"2.0.0",
		"V2.0.0",
		"v02.0.0",
		"v2.0.0-beta.01",
		" v2.0.0",
		"v2.0.0\n",
		"latest",
		"",
	])("the tag %j is refused for its form, as a pre-release and as a full release", (tagName) => {
		expect(refusedBy({ ...beta, tagName })).toBe("tag-form");
		expect(refusedBy({ ...full, tagName })).toBe("tag-form");
	});

	test("a refusal gives a reason that names the tag", () => {
		const verdict = imageTags({ ...full, tagName: "v2.0.0-rc.1" });
		expect(verdict).toMatchObject({
			kind: "refuse",
			reason: expect.stringContaining("v2.0.0-rc.1"),
		});
	});

	test("the server reports a published version as it was stamped", () => {
		for (const release of [beta, full]) {
			const verdict = imageTags(release);
			if (verdict.kind !== "publish") throw new Error("expected a version");
			expect(runningVersion({ ULTRASONICS_VERSION: verdict.version })).toBe(verdict.version);
		}
	});
});

describe("composeImageTags", () => {
	test("answers the tag of each service that runs the ultrasonics image", () => {
		const compose = `
services:
  ultrasonics:
    image: ghcr.io/xdgfx/ultrasonics:beta
  second:
    image: "ghcr.io/xdgfx/ultrasonics:2"
`;
		expect(composeImageTags(compose)).toEqual(["beta", "2"]);
	});

	test("ignores other images, services that build, and comments", () => {
		const compose = `
services:
  ultrasonics:
    # image: ghcr.io/xdgfx/ultrasonics:beta
    build:
      context: .
  proxy:
    image: caddy:2.10
  lookalike:
    image: ghcr.io/xdgfx/ultrasonics-docs:latest
`;
		expect(composeImageTags(compose)).toEqual([]);
	});

	test("reads an image named with no tag as `latest`, which is what Docker pulls", () => {
		expect(composeImageTags("services:\n  a:\n    image: ghcr.io/xdgfx/ultrasonics\n")).toEqual([
			"latest",
		]);
	});

	test("keeps whatever else follows the name, so that only a plain major version passes", () => {
		const compose = `
services:
  variable:
    image: ghcr.io/xdgfx/ultrasonics:\${TAG:-2}
  digest:
    image: ghcr.io/xdgfx/ultrasonics@sha256:0000
`;
		const tags = composeImageTags(compose);
		expect(tags).toHaveLength(2);
		for (const tag of tags) {
			expect(refusedBy({ ...full, composeImageTags: [tag] })).toBe("compose-tag");
		}
	});

	test("matches the image name whatever its case", () => {
		expect(composeImageTags("services:\n  a:\n    image: ghcr.io/XDGFX/ultrasonics:2\n")).toEqual([
			"2",
		]);
	});

	test("answers nothing for a file with no services", () => {
		expect(composeImageTags("networks:\n  proxied: {}\n")).toEqual([]);
	});
});

describe("the image-tags command", () => {
	const scratch = mkdtempSync(join(tmpdir(), "ultrasonics-image-tags-"));
	afterAll(() => rmSync(scratch, { recursive: true, force: true }));
	let checkouts = 0;

	const BUILDS = "services:\n  ultrasonics:\n    build:\n      context: .\n";
	const pulls = (tag: string) =>
		`services:\n  ultrasonics:\n    image: ghcr.io/xdgfx/ultrasonics:${tag}\n`;

	/**
	 * A checkout as the workflow makes one: a detached commit holding `files`, and a remote-tracking
	 * ref for each of `branches`. `ahead` adds a commit on top that no branch contains.
	 */
	const checkout = (options: {
		branches: string[];
		files?: Record<string, string>;
		ahead?: boolean;
	}) => {
		const root = join(scratch, `checkout-${checkouts++}`);
		mkdirSync(root);
		const git = (...args: string[]) => {
			const identity = ["-c", "user.name=test", "-c", "user.email=test@example.invalid"];
			const run = Bun.spawnSync(["git", ...identity, "-c", "commit.gpgsign=false", ...args], {
				cwd: root,
			});
			if (run.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${run.stderr.toString()}`);
		};
		const files = options.files ?? { "compose.yaml": BUILDS, "compose.proxy.yaml": BUILDS };
		for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text);
		git("init", "--quiet");
		git("add", "--all");
		git("commit", "--quiet", "--allow-empty", "--message", "release");
		for (const branch of options.branches)
			git("update-ref", `refs/remotes/origin/${branch}`, "HEAD");
		if (options.ahead) git("commit", "--quiet", "--allow-empty", "--message", "ahead");
		git("checkout", "--quiet", "--detach");
		return root;
	};

	const run = (root: string, event: unknown) => {
		const eventPath = join(root, ".event.json");
		const outputPath = join(root, ".output");
		writeFileSync(eventPath, JSON.stringify(event));
		writeFileSync(outputPath, "");
		const child = Bun.spawnSync([process.execPath, join(import.meta.dir, "image-tags.ts")], {
			cwd: root,
			env: { ...process.env, GITHUB_EVENT_PATH: eventPath, GITHUB_OUTPUT: outputPath },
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

	test("writes the version and tags of a release it allows as the job's outputs", () => {
		const result = run(checkout({ branches: ["revival"] }), published("v2.0.0-beta.1", true));
		expect(result).toMatchObject({
			exitCode: 0,
			output: "version=2.0.0-beta.1\ntags=2.0.0-beta.1 beta\n",
		});
	});

	test("reads the tags both compose files name", () => {
		const files = { "compose.yaml": pulls("2"), "compose.proxy.yaml": pulls("2") };
		const allowed = run(checkout({ branches: ["master"], files }), published("v2.0.0", false));
		expect(allowed).toMatchObject({
			exitCode: 0,
			output: "version=2.0.0\ntags=2.0.0 2.0 2 latest\n",
		});

		for (const stale of ["compose.yaml", "compose.proxy.yaml"]) {
			const root = checkout({ branches: ["master"], files: { ...files, [stale]: pulls("beta") } });
			const refused = run(root, published("v2.0.0", false));
			expect(refused).toMatchObject({ exitCode: 1, output: "" });
			expect(refused.stderr).toContain("compose-tag");
		}
	});

	test("refuses a full release on a commit only revival contains, and writes no output", () => {
		const result = run(checkout({ branches: ["revival"] }), published("v2.0.0", false));
		expect(result).toMatchObject({ exitCode: 1, output: "" });
		expect(result.stderr).toContain("full-release-outside-master");
	});

	test("counts a branch only when it contains the tagged commit", () => {
		const root = checkout({ branches: ["revival", "master"], ahead: true });
		const result = run(root, published("v2.0.0-beta.1", true));
		expect(result).toMatchObject({ exitCode: 1, output: "" });
		expect(result.stderr).toContain("beta-outside-trunk");
	});

	test("fails without output when a compose file is missing", () => {
		const root = checkout({ branches: ["master"], files: { "compose.yaml": pulls("2") } });
		const result = run(root, published("v2.0.0", false));
		expect(result.exitCode).not.toBe(0);
		expect(result.output).toBe("");
	});

	test("fails without output on an event that is not a release", () => {
		const result = run(checkout({ branches: ["revival", "master"] }), { ref: "refs/heads/master" });
		expect(result.exitCode).not.toBe(0);
		expect(result.output).toBe("");
	});
});

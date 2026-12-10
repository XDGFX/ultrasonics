// Rules every workflow in `.github/workflows` keeps (spec #276, decisions 25 and 27; spec #369):
// nothing but a published release can reach the registry or change a release, and no action runs
// from a tag that can be moved.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { IMAGE } from "../scripts/image-tags.ts";

const root = join(import.meta.dir, "..");
const directory = join(root, ".github", "workflows");

const Workflow = z.object({
	on: z.record(z.string(), z.unknown()),
	permissions: z.unknown(),
	env: z.record(z.string(), z.string()).optional(),
	jobs: z.record(
		z.string(),
		// Loose, so that a job's whole text can be searched, whatever its steps are made of.
		z.looseObject({
			if: z.string().optional(),
			permissions: z.record(z.string(), z.string()).optional(),
			env: z.record(z.string(), z.string()).optional(),
		}),
	),
});

const workflows = readdirSync(directory)
	.filter((file) => /\.ya?ml$/.test(file))
	.map((file) => {
		const text = readFileSync(join(directory, file), "utf8");
		return { file, text, ...Workflow.parse(Bun.YAML.parse(text)) };
	});
const jobs = workflows.flatMap(({ file, jobs }) =>
	Object.entries(jobs).map(([name, job]) => ({ job: `${file} › ${name}`, file, ...job })),
);

/** The only condition under which a job may reach the registry. */
const ON_A_RELEASE_ALONE = "github.event_name == 'release'";
/** A command or an action, in a job's JSON, that logs in to a registry, pushes an image or writes a tag. */
const REACHES_A_REGISTRY =
	/docker login|docker push|login-action|build-push-action|push=true|"push":"?true|--push\b|type=registry|imagetools create/;
/** A command or an action, in a job's JSON, that uploads to, creates or edits a GitHub release. */
const CHANGES_A_RELEASE =
	/gh release (upload|create|edit|delete)|action-gh-release|upload-release-asset/;

describe("the workflows", () => {
	test("pin every action to a commit, with its version in a comment", () => {
		const uses = workflows.flatMap(({ file, text }) =>
			text
				.split("\n")
				.filter((line) => /^\s*(- )?uses:/.test(line))
				.map((line) => `${file}: ${line.trim()}`),
		);
		expect(uses.length).toBeGreaterThan(0);
		const unpinned = uses.filter((line) => !/uses: \S+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/.test(line));
		expect(unpinned).toEqual([]);
	});

	test("give their token read access to the contents and nothing more by default", () => {
		for (const { file, permissions } of workflows) {
			expect({ file, permissions }).toEqual({ file, permissions: { contents: "read" } });
		}
	});

	test("let only image.yml's release jobs write packages", () => {
		const writers = jobs.filter((job) => job.permissions?.packages === "write");
		expect(writers.length).toBeGreaterThan(0);
		for (const { job, file, if: condition } of writers) {
			expect({ job, file, condition }).toEqual({
				job,
				file: "image.yml",
				condition: ON_A_RELEASE_ALONE,
			});
		}
	});

	test("reach a registry only from jobs that run on a release alone", () => {
		const reaching = jobs.filter((job) => REACHES_A_REGISTRY.test(JSON.stringify(job)));
		expect(reaching.length).toBeGreaterThan(0);
		for (const { job, if: condition } of reaching) {
			expect({ job, condition }).toEqual({ job, condition: ON_A_RELEASE_ALONE });
		}
	});

	test("let only desktop.yml's release job write contents, and change a release", () => {
		const writers = jobs.filter((job) => job.permissions?.contents === "write");
		const changing = jobs.filter((job) => CHANGES_A_RELEASE.test(JSON.stringify(job)));
		expect(writers.length).toBeGreaterThan(0);
		for (const { job, file, if: condition } of [...writers, ...changing]) {
			expect({ job, file, condition }).toEqual({
				job,
				file: "desktop.yml",
				condition: ON_A_RELEASE_ALONE,
			});
		}
		expect(changing.map(({ job }) => job)).toEqual(writers.map(({ job }) => job));
	});

	test("treat a release as published once, when it is published", () => {
		const onRelease = workflows.filter(({ on }) => "release" in on);
		expect(onRelease.length).toBeGreaterThan(0);
		for (const { file, on } of onRelease) {
			expect({ file, release: on.release }).toEqual({ file, release: { types: ["published"] } });
		}
	});

	test("name the image and describe it as the tag rules and the Dockerfile do", () => {
		const image = workflows.find(({ file }) => file === "image.yml");
		const dockerfile = readFileSync(join(root, "packages", "server", "Dockerfile"), "utf8");
		const label = /org\.opencontainers\.image\.description="([^"]+)"/.exec(dockerfile);
		expect(image?.env?.IMAGE).toBe(IMAGE);
		expect(image?.jobs.publish?.env?.DESCRIPTION).toBe(label?.[1]);
		expect(label?.[1]).toBeTruthy();
	});
});

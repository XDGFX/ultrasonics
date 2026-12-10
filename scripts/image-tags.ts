// Which image tags a published GitHub release writes (spec #276, decision 16; ADR-0033). The
// release workflow runs this before it builds anything: `bun scripts/image-tags.ts`, in a full
// checkout of the tagged commit, with the `GITHUB_EVENT_PATH` and `GITHUB_OUTPUT` a runner sets.
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

/** The image the workflow publishes; compose files are checked for its tags and no other image's. */
export const IMAGE = "ghcr.io/xdgfx/ultrasonics";

/** What the release workflow knows about a published release before it builds anything. */
export interface Release {
	/** The release's git tag, such as `v2.0.0-beta.1`. */
	tagName: string;
	/** GitHub's pre-release flag. */
	prerelease: boolean;
	/** The branches that contain the tagged commit, by their bare names. */
	branches: readonly string[];
	/** Every tag of the image that the compose files in the tagged commit name. */
	composeImageTags: readonly string[];
}

export type Rule =
	| "tag-form"
	| "major-below-2"
	| "flag-disagrees"
	| "beta-outside-trunk"
	| "full-release-outside-master"
	| "compose-tag";

export type Verdict =
	| { kind: "publish"; version: string; tags: string[] }
	| { kind: "refuse"; rule: Rule; reason: string };

/** `vX.Y.Z` or `vX.Y.Z-beta.N`: `beta.N` is the only pre-release form ADR-0033 names. */
const TAG = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-beta\.(0|[1-9]\d*))?$/;

export type VersionRule = Extract<Rule, "tag-form" | "major-below-2">;

export type ReleaseVersion =
	| { kind: "version"; version: string; major: string; minor: string; isBeta: boolean }
	| { kind: "refuse"; rule: VersionRule; reason: string };

/**
 * The 2.x version a release's tag names, or why it names none. The image's tags and the desktop
 * files (spec #369) share this rule, so a v1 release gets neither.
 */
export function releaseVersion(tagName: string): ReleaseVersion {
	const parts = TAG.exec(tagName);
	if (!parts) {
		return {
			kind: "refuse",
			rule: "tag-form",
			reason: `The tag ${JSON.stringify(tagName)} is neither vX.Y.Z nor vX.Y.Z-beta.N, the only forms a release may take.`,
		};
	}
	const [, major = "", minor = "", , betaSuffix] = parts;
	if (Number(major) < 2) {
		return {
			kind: "refuse",
			rule: "major-below-2",
			reason: `The tag ${tagName} is below version 2. This workflow publishes version 2 and later; version 1 is released from the v1 branch by its own workflow.`,
		};
	}
	return {
		kind: "version",
		version: tagName.slice(1),
		major,
		minor,
		isBeta: betaSuffix !== undefined,
	};
}

/** The version and tags to publish a release under, or why it must not be published. */
export function imageTags(release: Release): Verdict {
	const { tagName, prerelease, branches } = release;
	const refuse = (rule: Rule, reason: string): Verdict => ({ kind: "refuse", rule, reason });

	const named = releaseVersion(tagName);
	if (named.kind === "refuse") return named;
	const { version, major, minor, isBeta } = named;

	if (isBeta !== prerelease) {
		return refuse(
			"flag-disagrees",
			isBeta
				? `The tag ${tagName} is a beta, but the release is not marked as a pre-release.`
				: `The tag ${tagName} is a full release, but the release is marked as a pre-release.`,
		);
	}

	if (isBeta) {
		if (!branches.includes("revival") && !branches.includes("master")) {
			return refuse(
				"beta-outside-trunk",
				`The commit ${tagName} tags is in neither revival nor master, the only branches a beta is released from.`,
			);
		}
		return { kind: "publish", version, tags: [version, "beta"] };
	}

	if (!branches.includes("master")) {
		return refuse(
			"full-release-outside-master",
			`The commit ${tagName} tags is not in master, the only branch a full release, and so \`latest\`, comes from.`,
		);
	}
	const strays = release.composeImageTags.filter((tag) => tag !== major);
	if (strays.length > 0) {
		return refuse(
			"compose-tag",
			`The compose files name ${IMAGE} with ${strays.map((tag) => JSON.stringify(tag)).join(", ")}, and a full release needs them to name only ${JSON.stringify(major)}, its major version.`,
		);
	}
	return { kind: "publish", version, tags: [version, `${major}.${minor}`, major, "latest"] };
}

const ComposeFile = z.object({
	services: z.record(z.string(), z.object({ image: z.string().optional() })).optional(),
});

/**
 * The tag of each service in a compose file that runs {@link IMAGE}: `latest` when it names none,
 * and otherwise whatever follows the name, so a digest or a variable is not mistaken for a tag.
 */
export function composeImageTags(composeYaml: string): string[] {
	const { services = {} } = ComposeFile.parse(Bun.YAML.parse(composeYaml));
	const tags: string[] = [];
	for (const { image } of Object.values(services)) {
		if (image === undefined) continue;
		const rest = image.slice(IMAGE.length);
		const named = image.slice(0, IMAGE.length).toLowerCase() === IMAGE;
		if (!named || (rest !== "" && !rest.startsWith(":") && !rest.startsWith("@"))) continue;
		tags.push(rest === "" ? "latest" : rest.replace(/^:/, ""));
	}
	return tags;
}

/** The part of GitHub's `release` event payload the rules read. */
const ReleaseEvent = z.object({
	release: z.object({ tag_name: z.string(), prerelease: z.boolean() }),
});

/** The compose files a full release is checked against (decision 20). */
const COMPOSE_FILES = ["compose.yaml", "compose.proxy.yaml"];

/**
 * The remote branches that contain the checked-out commit. A shallow checkout has none, so the
 * workflow fetches the whole history first.
 */
function branchesContainingHead(root: string): string[] {
	const run = Bun.spawnSync(
		[
			"git",
			"for-each-ref",
			"--contains",
			"HEAD",
			"--format=%(refname:lstrip=3)",
			"refs/remotes/origin",
		],
		{ cwd: root },
	);
	if (run.exitCode !== 0) throw new Error(`git for-each-ref failed: ${run.stderr.toString()}`);
	return run.stdout.toString().split("\n").filter(Boolean);
}

function releaseFromRunner(root: string, eventPath: string): Release {
	const { release } = ReleaseEvent.parse(JSON.parse(readFileSync(eventPath, "utf8")));
	return {
		tagName: release.tag_name,
		prerelease: release.prerelease,
		branches: branchesContainingHead(root),
		composeImageTags: COMPOSE_FILES.flatMap((file) =>
			composeImageTags(readFileSync(join(root, file), "utf8")),
		),
	};
}

/** An error on the run's page, as a workflow command: its text is one escaped line. */
export function workflowError(title: string, message: string): string {
	const escaped = message.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
	return `::error title=${title}::${escaped}`;
}

/** Ends the job with an error on the run's page. */
function failJob(why: Rule | "unreadable", reason: string): never {
	console.error(workflowError(`Release refused (${why})`, reason));
	process.exit(1);
}

if (import.meta.main) {
	const { GITHUB_EVENT_PATH: eventPath, GITHUB_OUTPUT: outputPath } = process.env;
	if (!eventPath || !outputPath) {
		console.error(
			"image-tags runs in a GitHub Actions job: GITHUB_EVENT_PATH and GITHUB_OUTPUT must be set.",
		);
		process.exit(2);
	}
	let verdict: Verdict;
	try {
		verdict = imageTags(releaseFromRunner(process.cwd(), eventPath));
	} catch (error) {
		failJob("unreadable", error instanceof Error ? error.message : String(error));
	}
	if (verdict.kind === "refuse") failJob(verdict.rule, verdict.reason);
	console.log(`Publishing ${verdict.version} as: ${verdict.tags.join(" ")}`);
	appendFileSync(outputPath, `version=${verdict.version}\ntags=${verdict.tags.join(" ")}\n`);
}

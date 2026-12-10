// The version `desktop.yml` stamps into the desktop files (spec #369): a published 2.x release's
// own, and none for any other event, so the build reports the dev version. Run in a job as
// `bun scripts/desktop-version.ts`, with the `GITHUB_EVENT_NAME`, `GITHUB_EVENT_PATH` and
// `GITHUB_OUTPUT` a runner sets; it writes `version` and `stamped` as the job's outputs.
import { appendFileSync, readFileSync } from "node:fs";
import { z } from "zod";
import { DEV_VERSION } from "../packages/server/src/version.ts";
import { releaseVersion, workflowError } from "./image-tags.ts";

const ReleaseEvent = z.object({ release: z.object({ tag_name: z.string() }) });

const {
	GITHUB_EVENT_NAME: eventName,
	GITHUB_EVENT_PATH: eventPath,
	GITHUB_OUTPUT: outputPath,
} = process.env;
if (!eventName || !eventPath || !outputPath) {
	console.error(
		"desktop-version runs in a GitHub Actions job: GITHUB_EVENT_NAME, GITHUB_EVENT_PATH and GITHUB_OUTPUT must be set.",
	);
	process.exit(2);
}

if (eventName !== "release") {
	console.log(`A ${eventName} build, not a release's: unstamped, so it reports ${DEV_VERSION}.`);
	appendFileSync(outputPath, `version=${DEV_VERSION}\nstamped=false\n`);
	process.exit(0);
}

const { release } = ReleaseEvent.parse(JSON.parse(readFileSync(eventPath, "utf8")));
const named = releaseVersion(release.tag_name);
if (named.kind === "refuse") {
	console.error(workflowError(`No desktop files (${named.rule})`, named.reason));
	process.exit(1);
}
console.log(`Stamping the desktop files as ${named.version}.`);
appendFileSync(outputPath, `version=${named.version}\nstamped=true\n`);

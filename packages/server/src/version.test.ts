import { expect, test } from "bun:test";
import { DEV_VERSION, runningVersion } from "./version.ts";

test.each(["2.0.0", "2.0.0-beta.1", "10.20.30", "2.1.0-rc.2"])(
	"reads the stamped version %s from the environment",
	(stamped) => {
		expect(runningVersion({ ULTRASONICS_VERSION: stamped })).toBe(stamped);
	},
);

test("reads an unstamped build as the development version", () => {
	expect(DEV_VERSION).toBe("0.0.0-dev");
	expect(runningVersion({})).toBe(DEV_VERSION);
});

test.each(["", " ", "v2.0.0", "2.0", "2.0.0.1", "latest", "2.0.0-", "2.0.0 beta", "2.0.0\n"])(
	"reads the malformed stamp %j as the development version",
	(stamped) => {
		expect(runningVersion({ ULTRASONICS_VERSION: stamped })).toBe(DEV_VERSION);
	},
);

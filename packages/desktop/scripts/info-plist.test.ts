import { expect, test } from "bun:test";
import { BUNDLE_ID, bundleVersion, infoPlist, infoPlistKeys } from "./info-plist.ts";

test.each([
	["2.0.0", "2.0.0"],
	["2.1.0-beta.3", "2.1.0"],
	["0.0.0-smoke", "0.0.0"],
])("the bundle version of %p is %p", (version, expected) => {
	expect(bundleVersion(version)).toBe(expected);
});

test("a version that isn't numbered is refused", () => {
	expect(() => bundleVersion("dev")).toThrow("dev");
});

test("the app is a background app with the stamped version", () => {
	const keys = infoPlistKeys("2.1.0-beta.3");

	expect(keys.LSUIElement).toBe(true);
	expect(keys.CFBundleIdentifier).toBe(BUNDLE_ID);
	expect(keys.CFBundleShortVersionString).toBe("2.1.0-beta.3");
	expect(keys.CFBundleVersion).toBe("2.1.0");
});

// plutil is macOS's own property list reader.
test.skipIf(process.platform !== "darwin")(
	"macOS reads the written Info.plist back as its keys",
	() => {
		const version = "2.1.0-beta.3 <&>";
		const read = Bun.spawnSync(["plutil", "-convert", "json", "-o", "-", "-"], {
			stdin: new TextEncoder().encode(infoPlist(version)),
		});

		expect(read.stderr.toString()).toBe("");
		expect(JSON.parse(read.stdout.toString())).toEqual({
			...infoPlistKeys("2.1.0-beta.3"),
			CFBundleShortVersionString: version,
		});
	},
);

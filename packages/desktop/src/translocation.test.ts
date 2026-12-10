import { expect, test } from "bun:test";
import { originalPath } from "./translocation.ts";

test("a path that isn't translocated is its own original", () => {
	expect(originalPath("/Applications/ultrasonics.app/Contents/MacOS/ultrasonics")).toBe(
		"/Applications/ultrasonics.app/Contents/MacOS/ultrasonics",
	);
});

// Translocating a real app needs one Gatekeeper lets open; this asks the Security framework about
// a translocation path that no mount backs, which it answers with no original.
test.skipIf(process.platform !== "darwin")(
	"a translocation path macOS doesn't know is left as it is",
	() => {
		const path = "/private/var/folders/xx/T/AppTranslocation/0000/d/ultrasonics.app";
		expect(originalPath(path)).toBe(path);
	},
);

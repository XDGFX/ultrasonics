import { expect, test } from "bun:test";
import { byteSize } from "./byte-size.ts";

test.each([
	[0, "0.0 KB"],
	[1_500, "1.5 KB"],
	[999_000, "999.0 KB"],
	[999_960, "1.0 MB"],
	[1_000_000, "1.0 MB"],
	[2_540_000_000, "2.5 GB"],
])("gives %d bytes as %s", (bytes, shown) => {
	expect(byteSize(bytes)).toBe(shown);
});

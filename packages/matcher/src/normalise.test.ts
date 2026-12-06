import { expect, test } from "bun:test";
import { coreTitle } from "./normalise.ts";

test("a title's core is its name without the decorations, credits and punctuation of one release", () => {
	expect(
		[
			"Paper Boats",
			"Paper Boats - 2017 Remaster",
			"Paper Boats (Remastered 2011)",
			"Paper Boats [Explicit]",
			"Paper Boats (feat. Grace Hopper)",
			"PAPER BOATS feat. Grace Hopper",
		].map(coreTitle),
	).toEqual(Array.from({ length: 6 }, () => "paper boats"));
	expect(coreTitle("Don’t Wake the House")).toBe("dont wake the house");
	expect(coreTitle("Dont Wake the House")).toBe("dont wake the house");
});

test("a title of symbols alone is its own core, so two such titles don't share one", () => {
	expect(coreTitle("?")).toBe("?");
	expect(coreTitle("!!!")).toBe("!!!");
});

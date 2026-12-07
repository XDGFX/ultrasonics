import { afterAll } from "bun:test";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runConformance } from "@ultrasonics/plugin-sdk/conformance";
import itunesLibrary from "./index.ts";

// The conformance suite reads its fixtures when registered, so the file exists before any test.
const root = mkdtempSync(join(tmpdir(), "ultrasonics-itunes-library-conformance-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const mac = join(root, "music-mac.xml");
cpSync(join(import.meta.dir, "../test/fixtures/music-mac.xml"), mac);

runConformance(itunesLibrary, {
	persistentSettings: {
		valid: [
			{ playlistRoot: "D:\\Music", localRoot: join(root, "music") },
			{},
			{ playlistRoot: "", localRoot: " " },
			{ playlistRoot: "\\\\nas\\music", localRoot: "/music" },
		],
		invalid: [
			{ playlistRoot: "D:/Music" },
			{ localRoot: "/music" },
			{ playlistRoot: "Music", localRoot: "/music" },
			{ playlistRoot: "D:/Music", localRoot: "music" },
		],
	},
	instanceSettings: {
		inputs: {
			valid: [
				{ file: mac },
				{ file: "/itunes/Library.xml", filter: "road*" },
				{ file: "D:\\iTunes\\Library.xml" },
			],
			invalid: [{ file: "" }, { file: "Library.xml" }, {}],
		},
	},
});

import { afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runConformance } from "@ultrasonics/plugin-sdk/conformance";
import folderExport from "./index.ts";

const dir = mkdtempSync(join(tmpdir(), "ultrasonics-folder-export-conformance-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// The default song dict's one location names no file here, so every playlist is skipped.
runConformance(folderExport, {
	instanceSettings: {
		outputs: {
			valid: [{ dir }],
			invalid: [{ dir: "" }, { dir: "   " }, { dir: "export" }],
		},
	},
});

import { afterEach, expect, test } from "bun:test";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AppFiles, unpackAppFiles } from "./app-files.ts";

let folders: string[] = [];
afterEach(() => {
	for (const folder of folders) rmSync(folder, { recursive: true, force: true });
	folders = [];
});

function tempFolder(): string {
	const folder = mkdtempSync(join(tmpdir(), "ultrasonics-app-files-"));
	folders.push(folder);
	return folder;
}

/** A build's files, embedded as real files in a folder of their own. */
function build(hash: string, contents: Record<string, string>): AppFiles {
	const embedded = tempFolder();
	return {
		hash,
		files: Object.entries(contents).map(([path, text], index) => {
			const file = join(embedded, `file-${index}`);
			writeFileSync(file, text);
			return [path, file] as const;
		}),
	};
}

const CONTENTS = {
	"web/index.html": "<!doctype html>",
	"web/assets/app-1a2b.js": "console.log(1);",
	"migrations/meta/_journal.json": "{}",
};

test("unpacks each file into app/<hash>/ and gives the web and migrations folders", async () => {
	const dataFolder = tempFolder();

	const unpacked = await unpackAppFiles(dataFolder, build("abc123", CONTENTS));

	expect(unpacked).toEqual({
		web: join(dataFolder, "app", "abc123", "web"),
		migrations: join(dataFolder, "app", "abc123", "migrations"),
	});
	for (const [path, text] of Object.entries(CONTENTS)) {
		expect(readFileSync(join(dataFolder, "app", "abc123", path), "utf8")).toBe(text);
	}
});

test("a build already unpacked is not written again", async () => {
	const dataFolder = tempFolder();
	const first = build("abc123", CONTENTS);
	await unpackAppFiles(dataFolder, first);
	const index = join(dataFolder, "app", "abc123", "web", "index.html");
	writeFileSync(index, "changed since");
	for (const [, embedded] of first.files) rmSync(embedded);

	await unpackAppFiles(dataFolder, first);

	expect(readFileSync(index, "utf8")).toBe("changed since");
});

test("a build left half-unpacked is unpacked again", async () => {
	const dataFolder = tempFolder();
	const stray = join(dataFolder, "app", "abc123", "web", "stray.js");
	mkdirSync(join(stray, ".."), { recursive: true });
	writeFileSync(stray, "from a start that was cut off");

	await unpackAppFiles(dataFolder, build("abc123", CONTENTS));

	expect(existsSync(stray)).toBe(false);
	expect(readFileSync(join(dataFolder, "app", "abc123", "web", "index.html"), "utf8")).toBe(
		CONTENTS["web/index.html"],
	);
});

test("other builds' folders are removed", async () => {
	const dataFolder = tempFolder();
	await unpackAppFiles(dataFolder, build("old111", CONTENTS));

	await unpackAppFiles(dataFolder, build("new222", CONTENTS));

	expect(readdirSync(join(dataFolder, "app"))).toEqual(["new222"]);
});

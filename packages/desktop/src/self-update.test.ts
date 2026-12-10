import { afterEach, describe, expect, test } from "bun:test";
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
import {
	checksumOf,
	installedPath,
	relaunchPath,
	releaseFileName,
	removeSetAside,
	swapIn,
} from "./self-update.ts";

const folders: string[] = [];
const tempFolder = () => {
	const folder = mkdtempSync(join(tmpdir(), "self-update-"));
	folders.push(folder);
	return folder;
};
afterEach(() => {
	for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const bytes = (text: string) => new TextEncoder().encode(text);
const noUnzip = async () => {
	throw new Error("only macOS unzips");
};

describe("the release file", () => {
	test("is one of the files desktop.yml publishes, for every platform the app ships on, and never the disk image", () => {
		const workflow = readFileSync(
			join(import.meta.dir, "../../../.github/workflows/desktop.yml"),
			"utf8",
		);
		const published = /FILES: >-\n((?: +\S+\n)+)/.exec(workflow)?.[1]?.trim().split(/\s+/);
		const named = [
			releaseFileName("win32", "x64"),
			releaseFileName("darwin", "arm64"),
			releaseFileName("darwin", "x64"),
			releaseFileName("linux", "x64"),
			releaseFileName("linux", "arm64"),
		];
		// The disk images are for people; the app updates from the zips.
		expect(named.sort()).toEqual([...(published ?? [])].filter((f) => !f.endsWith(".dmg")).sort());
		expect(published).toContain("ultrasonics-mac-arm64.dmg");
		expect(releaseFileName("win32", "arm64")).toBeUndefined();
	});

	test("is found in SHA256SUMS by name, in either of sha256sum's modes", () => {
		const a = "a".repeat(64);
		const b = "B".repeat(64);
		const sums = `${a}  ultrasonics-linux-x64\n${b} *ultrasonics-windows-x64.exe\n`;
		expect(checksumOf(sums, "ultrasonics-linux-x64")).toBe(a);
		expect(checksumOf(sums, "ultrasonics-windows-x64.exe")).toBe("b".repeat(64));
		expect(checksumOf(sums, "ultrasonics-mac-x64.zip")).toBeUndefined();
	});

	test("replaces the .app bundle on macOS, and the executable elsewhere", () => {
		const exec = "/Applications/ultrasonics.app/Contents/MacOS/ultrasonics";
		expect(installedPath("darwin", exec)).toBe("/Applications/ultrasonics.app");
		expect(relaunchPath("darwin", "/Applications/ultrasonics.app")).toBe(
			join("/Applications/ultrasonics.app", "Contents", "MacOS", "ultrasonics"),
		);
		expect(installedPath("win32", "C:\\apps\\ultrasonics.exe")).toBe("C:\\apps\\ultrasonics.exe");
	});
});

describe("the swap", () => {
	test("on Linux, renames the new file over the old, executable", async () => {
		const folder = tempFolder();
		const installed = join(folder, "ultrasonics");
		writeFileSync(installed, "old");
		await swapIn(installed, bytes("new"), { platform: "linux", unzip: noUnzip });
		expect(readFileSync(installed, "utf8")).toBe("new");
		expect(readdirSync(folder)).toEqual(["ultrasonics"]);
	});

	test("on Windows, sets the running .exe aside and the next start removes it", async () => {
		const folder = tempFolder();
		const installed = join(folder, "ultrasonics.exe");
		writeFileSync(installed, "old");
		await swapIn(installed, bytes("new"), { platform: "win32", unzip: noUnzip });
		expect(readFileSync(installed, "utf8")).toBe("new");
		expect(readFileSync(join(folder, ".ultrasonics.exe.old"), "utf8")).toBe("old");

		await removeSetAside("win32", installed);
		expect(readdirSync(folder)).toEqual(["ultrasonics.exe"]);
	});

	test("on macOS, trades the unpacked bundle for the running one", async () => {
		const folder = tempFolder();
		const installed = join(folder, "ultrasonics.app");
		mkdirSync(installed);
		writeFileSync(join(installed, "version"), "old");
		const unzip = async (_zip: string, into: string) => {
			mkdirSync(join(into, "ultrasonics.app"));
			writeFileSync(join(into, "ultrasonics.app", "version"), "new");
		};
		await swapIn(installed, bytes("zip"), { platform: "darwin", unzip });
		expect(readFileSync(join(installed, "version"), "utf8")).toBe("new");
		expect(readdirSync(folder).sort()).toEqual([".ultrasonics.app.old", "ultrasonics.app"]);

		await removeSetAside("darwin", join(installed, "Contents", "MacOS", "ultrasonics"));
		expect(readdirSync(folder)).toEqual(["ultrasonics.app"]);
	});

	test("on macOS, a bundle that won't unpack leaves the running one where it was", async () => {
		const folder = tempFolder();
		const installed = join(folder, "ultrasonics.app");
		mkdirSync(installed);
		const unzip = async () => {
			throw new Error("not a zip");
		};
		await expect(swapIn(installed, bytes("junk"), { platform: "darwin", unzip })).rejects.toThrow(
			"not a zip",
		);
		expect(existsSync(installed)).toBe(true);
		expect(readdirSync(folder)).toEqual(["ultrasonics.app"]);
	});
});

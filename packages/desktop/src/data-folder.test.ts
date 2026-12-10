import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { dataFolder } from "./data-folder.ts";

test("on Windows it is in %LOCALAPPDATA%", () => {
	expect(
		dataFolder({
			platform: "win32",
			env: { LOCALAPPDATA: "C:\\Users\\cal\\AppData\\Local" },
			home: "C:\\Users\\cal",
		}),
	).toBe("C:\\Users\\cal\\AppData\\Local\\ultrasonics");
});

test("on Windows without %LOCALAPPDATA% it is in the profile's AppData\\Local", () => {
	expect(dataFolder({ platform: "win32", env: {}, home: "C:\\Users\\cal" })).toBe(
		"C:\\Users\\cal\\AppData\\Local\\ultrasonics",
	);
});

test("on macOS it is in Application Support", () => {
	expect(dataFolder({ platform: "darwin", env: {}, home: "/Users/cal" })).toBe(
		"/Users/cal/Library/Application Support/ultrasonics",
	);
});

test("on Linux it is in $XDG_DATA_HOME", () => {
	expect(
		dataFolder({ platform: "linux", env: { XDG_DATA_HOME: "/srv/data" }, home: "/home/cal" }),
	).toBe("/srv/data/ultrasonics");
});

test.each([undefined, "", "  ", "relative/data"])(
	"on Linux with XDG_DATA_HOME=%p it is in ~/.local/share",
	(xdg) => {
		expect(dataFolder({ platform: "linux", env: { XDG_DATA_HOME: xdg }, home: "/home/cal" })).toBe(
			"/home/cal/.local/share/ultrasonics",
		);
	},
);

test.each(["win32", "darwin", "linux"] as const)("DATA_DIR wins on %s", (platform) => {
	expect(
		dataFolder({
			platform,
			env: { DATA_DIR: " my-data ", LOCALAPPDATA: "C:\\Local", XDG_DATA_HOME: "/srv/data" },
			home: "/home/cal",
		}),
	).toBe(resolve("my-data"));
});

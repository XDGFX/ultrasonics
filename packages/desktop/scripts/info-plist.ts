/** The Mac app's bundle identifier, which a quit Apple event is addressed to. */
export const BUNDLE_ID = "io.github.xdgfx.ultrasonics";
export const EXECUTABLE = "ultrasonics";
export const ICON_FILE = "ultrasonics.icns";
/** The oldest macOS Bun 1.4.2 runs on: the `minos` of its own executable's `LC_BUILD_VERSION`. */
export const MINIMUM_MACOS = "13.0";

/**
 * `CFBundleVersion` takes only up to three period-separated integers, so a pre-release's suffix is
 * dropped there; `CFBundleShortVersionString`, which Finder shows, keeps the stamped version.
 */
export function bundleVersion(version: string): string {
	const numbers = version.match(/^\d+(\.\d+){0,2}/)?.[0];
	if (!numbers) throw new Error(`The version ${version} doesn't start with a number`);
	return numbers;
}

const escaped = (text: string) =>
	text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** The keys a Mac app's `Info.plist` holds, as the desktop spec lists them. */
export function infoPlistKeys(version: string): Record<string, string | boolean> {
	return {
		CFBundleIdentifier: BUNDLE_ID,
		CFBundleName: "ultrasonics",
		CFBundleDisplayName: "ultrasonics",
		CFBundleExecutable: EXECUTABLE,
		CFBundleIconFile: ICON_FILE,
		CFBundlePackageType: "APPL",
		CFBundleShortVersionString: version,
		CFBundleVersion: bundleVersion(version),
		LSMinimumSystemVersion: MINIMUM_MACOS,
		NSHighResolutionCapable: true,
		// A background app, in the menu bar only, with no Dock icon (ADR-0045 §1).
		LSUIElement: true,
	};
}

/** `Info.plist` as XML, for the app stamped with `version`. */
export function infoPlist(version: string): string {
	const entries = Object.entries(infoPlistKeys(version)).map(
		([key, value]) =>
			`\t<key>${key}</key>\n\t${typeof value === "boolean" ? `<${value}/>` : `<string>${escaped(value)}</string>`}`,
	);
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
		'<plist version="1.0">',
		"<dict>",
		...entries,
		"</dict>",
		"</plist>",
		"",
	].join("\n");
}

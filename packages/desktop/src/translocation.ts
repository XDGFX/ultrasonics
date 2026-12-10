import { dlopen, type Pointer, ptr } from "bun:ffi";

/**
 * Where a translocated app really is. macOS runs a quarantined app opened where it was unpacked
 * from a read-only copy under `AppTranslocation`, which an update can't replace; the original
 * is still where the user left it, and writable.
 */
const TRANSLOCATED = "/AppTranslocation/";

function load() {
	const security = dlopen("/System/Library/Frameworks/Security.framework/Security", {
		SecTranslocateCreateOriginalPathForURL: { args: ["ptr", "ptr"], returns: "ptr" },
	});
	const foundation = dlopen("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation", {
		CFURLCreateFromFileSystemRepresentation: {
			args: ["ptr", "ptr", "i64", "bool"],
			returns: "ptr",
		},
		CFURLGetFileSystemRepresentation: { args: ["ptr", "bool", "ptr", "i64"], returns: "bool" },
		CFRelease: { args: ["ptr"], returns: "void" },
	});
	return { ...security.symbols, ...foundation.symbols };
}
let loaded: ReturnType<typeof load> | undefined;

/** The path `path` was translocated from, or `path` itself when it wasn't, or isn't macOS. */
export function originalPath(path: string): string {
	if (process.platform !== "darwin" || !path.includes(TRANSLOCATED)) return path;
	loaded ??= load();
	const bytes = Buffer.from(path, "utf8");
	const url = loaded.CFURLCreateFromFileSystemRepresentation(null, ptr(bytes), bytes.length, true);
	if (!url) return path;
	try {
		const original = loaded.SecTranslocateCreateOriginalPathForURL(url, null) as Pointer | null;
		if (!original) return path;
		try {
			const out = Buffer.alloc(4096);
			if (!loaded.CFURLGetFileSystemRepresentation(original, true, ptr(out), out.length)) {
				return path;
			}
			return out.toString("utf8", 0, out.indexOf(0));
		} finally {
			loaded.CFRelease(original);
		}
	} finally {
		loaded.CFRelease(url);
	}
}

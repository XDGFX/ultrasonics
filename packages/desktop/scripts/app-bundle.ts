// Wraps a compiled macOS binary as ultrasonics.app, on macOS, from the repository root:
//   bun run app-bundle -- --binary dist/desktop/ultrasonics-darwin-<arch> --version <version>
// Writes dist/desktop/mac-<arch>/ultrasonics.app, signed ad hoc (ADR-0045 §2), zips it as
// dist/desktop/ultrasonics-mac-<arch>.zip, and puts it in dist/desktop/ultrasonics-mac-<arch>.dmg.
import { chmodSync, copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { EXECUTABLE, ICON_FILE, infoPlist } from "./info-plist.ts";

const USAGE =
	"Usage: bun run app-bundle -- --binary dist/desktop/ultrasonics-darwin-<arch> --version <version>";

function options(): { binary: string; version: string; arch: string } {
	try {
		const { values } = parseArgs({
			args: Bun.argv.slice(2).filter((arg) => arg !== "--"),
			options: { binary: { type: "string" }, version: { type: "string" } },
		});
		const arch = basename(values.binary ?? "").match(/^ultrasonics-darwin-(arm64|x64)$/)?.[1];
		if (values.binary && values.version && arch)
			return { binary: values.binary, version: values.version, arch };
	} catch (error) {
		console.error(error instanceof Error ? error.message : error);
	}
	console.error(USAGE);
	process.exit(2);
}
const { binary, version, arch } = options();

const repo = resolve(import.meta.dir, "..", "..", "..");
const outDir = join(repo, "dist", "desktop");
const app = join(outDir, `mac-${arch}`, "ultrasonics.app");
const zip = join(outDir, `ultrasonics-mac-${arch}.zip`);
const dmg = join(outDir, `ultrasonics-mac-${arch}.dmg`);

/** Runs `command`, and stops if it fails. */
function run(command: string[]): void {
	console.log(`$ ${command.join(" ")}`);
	const { exitCode } = Bun.spawnSync(command, { stdout: "inherit", stderr: "inherit" });
	if (exitCode !== 0) process.exit(exitCode || 1);
}

rmSync(app, { recursive: true, force: true });
rmSync(zip, { force: true });
mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
mkdirSync(join(app, "Contents", "Resources"));
const executable = join(app, "Contents", "MacOS", EXECUTABLE);
copyFileSync(binary, executable);
chmodSync(executable, 0o755);
writeFileSync(join(app, "Contents", "Info.plist"), infoPlist(version));
copyFileSync(
	join(import.meta.dir, "..", "assets", ICON_FILE),
	join(app, "Contents", "Resources", ICON_FILE),
);

run(["plutil", "-lint", join(app, "Contents", "Info.plist")]);
// Editing the bundle around the linker-signed binary breaks its signature, and macOS reports a
// quarantined app with a broken one as damaged, with no way past. An ad-hoc signature is free.
run(["codesign", "--force", "--deep", "--sign", "-", app]);
run(["codesign", "--verify", "--deep", "--strict", "--verbose=2", app]);
run(["ditto", "-c", "-k", "--keepParent", app, zip]);
console.log(`${relative(repo, zip)}: ${(Bun.file(zip).size / 1_000_000).toFixed(1)} MB`);

// The disk image people download: the app beside a link to Applications, to drag it onto, over
// dmg-background.html's picture. The zip stays, as what the app updates itself from. dmgbuild
// writes Finder's layout itself, so no Finder runs (`pip install -r scripts/dmg-requirements.txt`).
const assets = join(import.meta.dir, "..", "assets");
const background = join(outDir, "dmg-background.tiff");
rmSync(dmg, { force: true });
// One TIFF holding both sizes, so Finder draws the 2x one on a Retina screen.
run([
	"tiffutil",
	"-cathidpicheck",
	join(assets, "dmg-background.png"),
	join(assets, "dmg-background@2x.png"),
	"-out",
	background,
]);
const dmgbuild = process.env.DMGBUILD ?? "dmgbuild";
// Writable first, so dmg-layout.py can mend the layout before it is compressed.
const writable = join(outDir, `ultrasonics-mac-${arch}-rw.dmg`);
rmSync(writable, { force: true });
run([
	dmgbuild,
	"-s",
	join(import.meta.dir, "dmg-settings.py"),
	"-D",
	`app=${app}`,
	"-D",
	`background=${background}`,
	"ultrasonics",
	writable,
]);
const mountPoint = join(outDir, `dmg-mount-${arch}`);
rmSync(mountPoint, { recursive: true, force: true });
mkdirSync(mountPoint);
run(["hdiutil", "attach", "-nobrowse", "-mountpoint", mountPoint, writable]);
try {
	// dmgbuild's own Python, which has ds_store: its venv's, when DMGBUILD names one.
	const python = process.env.DMGBUILD ? join(dirname(dmgbuild), "python3") : "python3";
	run([python, join(import.meta.dir, "dmg-layout.py"), mountPoint]);
} finally {
	run(["hdiutil", "detach", mountPoint]);
}
run(["hdiutil", "convert", writable, "-format", "UDZO", "-o", dmg]);
rmSync(writable, { force: true });
console.log(`${relative(repo, dmg)}: ${(Bun.file(dmg).size / 1_000_000).toFixed(1)} MB`);

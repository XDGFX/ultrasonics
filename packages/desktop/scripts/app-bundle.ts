// Wraps a compiled macOS binary as ultrasonics.app, on macOS, from the repository root:
//   bun run app-bundle -- --binary dist/desktop/ultrasonics-darwin-<arch> --version <version>
// Writes dist/desktop/mac-<arch>/ultrasonics.app, signed ad hoc (ADR-0045 §2), zips it as
// dist/desktop/ultrasonics-mac-<arch>.zip, and puts it in dist/desktop/ultrasonics-mac-<arch>.dmg.
import { chmodSync, copyFileSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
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

// The disk image people download: the app beside a link to Applications, to drag it onto. The zip
// stays, as what the app updates itself from.
const staging = join(outDir, `dmg-${arch}`);
rmSync(staging, { recursive: true, force: true });
rmSync(dmg, { force: true });
mkdirSync(staging);
run(["ditto", app, join(staging, "ultrasonics.app")]);
symlinkSync("/Applications", join(staging, "Applications"));
run([
	"hdiutil",
	"create",
	"-volname",
	"ultrasonics",
	"-srcfolder",
	staging,
	"-format",
	"UDZO",
	"-ov",
	dmg,
]);
rmSync(staging, { recursive: true, force: true });
console.log(`${relative(repo, dmg)}: ${(Bun.file(dmg).size / 1_000_000).toFixed(1)} MB`);

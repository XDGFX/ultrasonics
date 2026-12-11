import { createHash } from "node:crypto";
import { chmod, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { InstallableRelease, SelfUpdater, UpdateProgress } from "@ultrasonics/server";

/** Where every release's files are published (ADR-0047 §2): never an address from the browser. */
export const RELEASE_DOWNLOADS = "https://github.com/XDGFX/ultrasonics/releases/download";
export const CHECKSUMS_FILE = "SHA256SUMS";
/** A constant, as the update check's: the download says nothing about the install. */
export const DOWNLOAD_USER_AGENT = "ultrasonics-update";
export const DOWNLOAD_TIMEOUT_MS = 300_000;

/** The name of a copy set aside by a swap, which the next start removes. */
const OLD = ".old";
/** Where a macOS update unpacks before it is moved into place. */
const UNPACKED = ".ultrasonics-update";

/** The release file built for this OS and architecture, as `desktop.yml` names it. */
export function releaseFileName(platform: NodeJS.Platform, arch: string): string | undefined {
	if (arch !== "x64" && arch !== "arm64") return undefined;
	if (platform === "darwin") return `ultrasonics-mac-${arch}.zip`;
	if (platform === "linux") return `ultrasonics-linux-${arch}`;
	if (platform === "win32" && arch === "x64") return "ultrasonics-windows-x64.exe";
	return undefined;
}

/** The checksum `sha256sum` wrote for `file`, if `SHA256SUMS` has one. */
export function checksumOf(sums: string, file: string): string | undefined {
	for (const line of sums.split("\n")) {
		const match = /^([0-9a-f]{64}) [ *](.+)$/i.exec(line.trim());
		if (match?.[2] === file) return match[1]?.toLowerCase();
	}
	return undefined;
}

/**
 * What the swap replaces: the `.app` bundle on macOS, whose executable runs three folders down,
 * and the executable itself elsewhere.
 */
export function installedPath(platform: NodeJS.Platform, execPath: string): string {
	return platform === "darwin" ? dirname(dirname(dirname(execPath))) : execPath;
}

/** The executable to start once the swap is done. */
export function relaunchPath(platform: NodeJS.Platform, installed: string): string {
	return platform === "darwin" ? join(installed, "Contents", "MacOS", "ultrasonics") : installed;
}

const asideOf = (installed: string) => join(dirname(installed), `.${basename(installed)}${OLD}`);

export interface SwapSystem {
	platform: NodeJS.Platform;
	/** Unpacks a `.zip` into a folder, as `ditto -x -k` does. */
	unzip(zip: string, into: string): Promise<void>;
}

/**
 * Puts `bytes` in place of the running app by renames (ADR-0047 §5). A failure part-way puts the
 * running copy back, so the app left behind is always one that starts.
 */
export async function swapIn(
	installed: string,
	bytes: Uint8Array,
	system: SwapSystem,
): Promise<void> {
	const aside = asideOf(installed);
	await rm(aside, { recursive: true, force: true });

	if (system.platform === "linux") {
		const incoming = `${installed}.update`;
		await writeFile(incoming, bytes);
		await chmod(incoming, 0o755);
		// Linux replaces the name; the running process keeps the file it opened.
		await rename(incoming, installed);
		return;
	}

	if (system.platform === "win32") {
		// Windows won't overwrite a running .exe, but lets it be renamed.
		await rename(installed, aside);
		try {
			await writeFile(installed, bytes);
		} catch (error) {
			await rename(aside, installed);
			throw error;
		}
		return;
	}

	// macOS: unpack the bundle beside the running one, then trade places.
	const folder = join(dirname(installed), UNPACKED);
	const zip = `${folder}.zip`;
	await rm(folder, { recursive: true, force: true });
	await mkdir(folder, { recursive: true });
	try {
		await writeFile(zip, bytes);
		await system.unzip(zip, folder);
		await rename(installed, aside);
		try {
			await rename(join(folder, "ultrasonics.app"), installed);
		} catch (error) {
			await rename(aside, installed);
			throw error;
		}
	} finally {
		await rm(folder, { recursive: true, force: true });
		await rm(zip, { force: true });
	}
}

/** Removes the copy an update set aside, now that the new one is running. */
export async function removeSetAside(platform: NodeJS.Platform, execPath: string): Promise<void> {
	await rm(asideOf(installedPath(platform, execPath)), { recursive: true, force: true });
}

export interface SelfUpdateSystem extends SwapSystem {
	arch: string;
	execPath: string;
	fetch(
		url: string,
		init: { headers: Record<string, string>; signal: AbortSignal },
	): Promise<Response>;
	/** Stops as quit does, then starts `executable`; called once the answer has gone. */
	restartInto(executable: string): void;
	logger: { info(message: string): void; warn(message: string): void };
}

const failed = (message: string) => ({ ok: false as const, message });

/** A read-only volume, as a mounted disk image is, or a folder this user can't write to. */
const cantWriteThere = (error: unknown) =>
	["EROFS", "EACCES", "EPERM"].includes((error as NodeJS.ErrnoException | undefined)?.code ?? "");

/** The desktop app's updater: download, check, swap, restart (ADR-0047). */
export function desktopSelfUpdater(system: SelfUpdateSystem): SelfUpdater {
	let busy = false;
	let progress: UpdateProgress = null;
	/** Reads `url`; with `track`, counts the bytes into `progress` as they arrive. */
	const download = async (url: string, track = false) => {
		const response = await system.fetch(url, {
			headers: { "User-Agent": DOWNLOAD_USER_AGENT },
			signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
		});
		if (!response.ok) throw new Error(`${url} answered ${response.status}`);
		if (!track || !response.body) return new Uint8Array(await response.arrayBuffer());
		const length = Number(response.headers.get("content-length"));
		const total = Number.isInteger(length) && length > 0 ? length : null;
		const chunks: Uint8Array[] = [];
		let received = 0;
		progress = { received, total };
		for await (const chunk of response.body) {
			chunks.push(chunk);
			received += chunk.byteLength;
			progress = { received, total };
		}
		return Buffer.concat(chunks);
	};

	return {
		progress: () => progress,
		async install(release: InstallableRelease) {
			const file = releaseFileName(system.platform, system.arch);
			if (file === undefined)
				return failed(`There's no ultrasonics app for ${system.platform} ${system.arch}.`);
			if (busy) return failed("An update is already being installed.");
			busy = true;
			let restarting = false;
			try {
				const base = `${RELEASE_DOWNLOADS}/${encodeURIComponent(release.tag)}`;
				let sums: string;
				let bytes: Uint8Array;
				try {
					sums = new TextDecoder().decode(await download(`${base}/${CHECKSUMS_FILE}`));
					bytes = await download(`${base}/${file}`, true);
				} catch (error) {
					system.logger.warn(
						`The update to ${release.version} couldn't be downloaded: ${String(error)}`,
					);
					return failed(
						`${release.version} couldn't be downloaded. Check the connection, or download it from the release page.`,
					);
				}
				const expected = checksumOf(sums, file);
				const actual = createHash("sha256").update(bytes).digest("hex");
				if (expected === undefined || expected !== actual) {
					system.logger.warn(
						`The download of ${file} for ${release.version} didn't match its checksum; discarded.`,
					);
					return failed(
						`The download didn't match the release's checksum, so it was discarded and nothing changed.`,
					);
				}
				const installed = installedPath(system.platform, system.execPath);
				try {
					await swapIn(installed, bytes, system);
				} catch (error) {
					system.logger.warn(
						`The update to ${release.version} couldn't replace ${installed}: ${String(error)}`,
					);
					return failed(
						cantWriteThere(error)
							? `ultrasonics is running from somewhere it can't change, such as its disk image. Drag it into Applications, open it from there, and update again.`
							: `ultrasonics couldn't replace itself at ${installed}. Download ${release.version} from the release page instead.`,
					);
				}
				system.logger.info(`Updated to ${release.version}; restarting.`);
				system.restartInto(relaunchPath(system.platform, installed));
				restarting = true;
				return { ok: true as const };
			} finally {
				// Once restarting, it stays busy: the app is on its way out.
				// A failure clears the bar; a restart leaves it full until the app stops.
				if (!restarting) {
					busy = false;
					progress = null;
				}
			}
		},
	};
}

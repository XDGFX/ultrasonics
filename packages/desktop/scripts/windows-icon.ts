// Makes packages/desktop/assets/ultrasonics.ico, the exe's icon and so the tray's, from the logo's
// mark (ADR-0027), from the repository root:
//   bun packages/desktop/scripts/windows-icon.ts
// Needs `rsvg-convert` (librsvg). The mark is drawn on a 16 px grid, so every size is a multiple of it.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/** The sizes the icon holds, in px. */
export const ICON_SIZES = [16, 32, 48, 64, 128, 256] as const;

const HEADER_BYTES = 6;
const ENTRY_BYTES = 16;

/**
 * An `.ico` holding each PNG as one image, which Windows has read since Vista. A side of 256 is
 * written as 0, as the format requires.
 */
export function icoOf(pngs: Uint8Array[]): Uint8Array<ArrayBuffer> {
	const directoryBytes = HEADER_BYTES + ENTRY_BYTES * pngs.length;
	const ico = new Uint8Array(directoryBytes + pngs.reduce((sum, png) => sum + png.byteLength, 0));
	const view = new DataView(ico.buffer);
	view.setUint16(2, 1, true); // an icon, not a cursor
	view.setUint16(4, pngs.length, true);
	let offset = directoryBytes;
	pngs.forEach((png, index) => {
		const header = new DataView(png.buffer, png.byteOffset, png.byteLength);
		// The IHDR chunk always comes first: width and height after the 8-byte signature and its own 8.
		const width = header.getUint32(16);
		const height = header.getUint32(20);
		if (width > 256 || height > 256)
			throw new Error(`An icon is at most 256 px; this is ${width} × ${height}`);
		const entry = HEADER_BYTES + ENTRY_BYTES * index;
		view.setUint8(entry, width % 256);
		view.setUint8(entry + 1, height % 256);
		view.setUint16(entry + 4, 1, true); // colour planes
		view.setUint16(entry + 6, 32, true); // bits per pixel
		view.setUint32(entry + 8, png.byteLength, true);
		view.setUint32(entry + 12, offset, true);
		ico.set(png, offset);
		offset += png.byteLength;
	});
	return ico;
}

if (import.meta.main) {
	const repo = resolve(import.meta.dir, "..", "..", "..");
	const mark = join(repo, "packages", "web", "public", "mark.svg");
	const scratch = mkdtempSync(join(tmpdir(), "ultrasonics-icon-"));
	try {
		const pngs = ICON_SIZES.map((size) => {
			const png = join(scratch, `${size}.png`);
			const { exitCode, stderr } = Bun.spawnSync([
				"rsvg-convert",
				`--width=${size}`,
				`--height=${size}`,
				mark,
				`--output=${png}`,
			]);
			if (exitCode !== 0) throw new Error(`rsvg-convert failed: ${stderr.toString()}`);
			return readFileSync(png);
		});
		writeFileSync(join(import.meta.dir, "..", "assets", "ultrasonics.ico"), icoOf(pngs));
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
}

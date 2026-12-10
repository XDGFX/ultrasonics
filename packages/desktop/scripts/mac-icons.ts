// Draws the Mac app's icons from the ADR-0027 mark, on macOS, from the repository root:
//   bun packages/desktop/scripts/mac-icons.ts
// Writes packages/desktop/assets/: ultrasonics.icns, and the menu bar's template image,
// menu-bar-icon.png and menu-bar-icon@2x.png (the mark's white face, black on clear). The output is
// committed; run this again only when the mark changes.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { deflateSync } from "node:zlib";

const repo = resolve(import.meta.dir, "..", "..", "..");
const assets = join(repo, "packages", "desktop", "assets");
const mark = readFileSync(join(repo, "packages", "web", "public", "mark.svg"), "utf8");

/** The mark's 16 × 16 pixels as colours, from its one-pixel `<rect>`s over a full background. */
function markPixels(): { side: number; background: string; at: Map<string, string> } {
	const side = Number(mark.match(/viewBox="0 0 (\d+) \1"/)?.[1]);
	const at = new Map<string, string>();
	let background = "";
	for (const [, attributes = ""] of mark.matchAll(/<rect ([^>]*)\/>/g)) {
		const value = (name: string) => attributes.match(new RegExp(`\\b${name}="([^"]+)"`))?.[1];
		const fill = value("fill") ?? "";
		if (value("width") === String(side)) background = fill;
		else at.set(`${value("x")},${value("y")}`, fill);
	}
	if (!side || !background || at.size === 0)
		throw new Error("mark.svg isn't the pixel grid expected");
	return { side, background, at };
}

function rgb(hex: string): [number, number, number] {
	const n = Number.parseInt(hex.slice(1), 16);
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** An RGBA image as a PNG, with no filtering. */
function png(side: number, rgba: Uint8Array): Uint8Array {
	const crcTable = Array.from({ length: 256 }, (_, n) => {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		return c >>> 0;
	});
	const crc = (bytes: Uint8Array) => {
		let c = 0xffffffff;
		for (const byte of bytes) c = (crcTable[(c ^ byte) & 255] ?? 0) ^ (c >>> 8);
		return (c ^ 0xffffffff) >>> 0;
	};
	const chunk = (type: string, data: Uint8Array) => {
		const out = new Uint8Array(12 + data.length);
		const view = new DataView(out.buffer);
		view.setUint32(0, data.length);
		out.set(new TextEncoder().encode(type), 4);
		out.set(data, 8);
		view.setUint32(8 + data.length, crc(out.subarray(4, 8 + data.length)));
		return out;
	};
	const header = new Uint8Array(13);
	const view = new DataView(header.buffer);
	view.setUint32(0, side);
	view.setUint32(4, side);
	header.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA, no interlace
	const rows = new Uint8Array(side * (side * 4 + 1));
	for (let y = 0; y < side; y++)
		rows.set(rgba.subarray(y * side * 4, (y + 1) * side * 4), y * (side * 4 + 1) + 1);
	return Buffer.concat([
		new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk("IHDR", header),
		chunk("IDAT", deflateSync(rows)),
		chunk("IEND", new Uint8Array()),
	]);
}

const { side, background, at } = markPixels();

/** The menu bar's template image: the white face only, one black pixel per mark pixel at `scale`. */
function template(scale: number): Uint8Array {
	const size = side * scale;
	const rgba = new Uint8Array(size * size * 4);
	for (let y = 0; y < size; y++)
		for (let x = 0; x < size; x++)
			if (at.get(`${Math.floor(x / scale)},${Math.floor(y / scale)}`) === "#ffffff")
				rgba[(y * size + x) * 4 + 3] = 255;
	return png(size, rgba);
}

/**
 * The 1024 px app icon: the mark on a rounded square inside Apple's icon grid (an 824 px body on a
 * 1024 px canvas, here 832 so each mark pixel is a whole 52 px), corners antialiased.
 */
function appIcon(): Uint8Array {
	const size = 1024;
	const body = 832;
	const margin = (size - body) / 2;
	const radius = 186;
	const cell = body / side;
	const rgba = new Uint8Array(size * size * 4);
	/** How much of the pixel at (x, y) the rounded square covers, sampled 4 × 4. */
	const coverage = (x: number, y: number) => {
		let inside = 0;
		for (let i = 0; i < 4; i++)
			for (let j = 0; j < 4; j++) {
				const px = x + (i + 0.5) / 4 - margin;
				const py = y + (j + 0.5) / 4 - margin;
				const dx = Math.max(radius - px, 0, px - (body - radius));
				const dy = Math.max(radius - py, 0, py - (body - radius));
				if (px >= 0 && py >= 0 && px < body && py < body && dx * dx + dy * dy <= radius * radius)
					inside++;
			}
		return inside / 16;
	};
	for (let y = 0; y < size; y++)
		for (let x = 0; x < size; x++) {
			const alpha = coverage(x, y);
			if (alpha === 0) continue;
			const key = `${Math.floor((x - margin) / cell)},${Math.floor((y - margin) / cell)}`;
			const [r, g, b] = rgb(at.get(key) ?? background);
			rgba.set([r, g, b, Math.round(alpha * 255)], (y * size + x) * 4);
		}
	return png(size, rgba);
}

function run(command: string[]): void {
	const { exitCode, stderr } = Bun.spawnSync(command, { stdout: "ignore", stderr: "pipe" });
	if (exitCode !== 0) throw new Error(`${command.join(" ")} failed: ${stderr.toString()}`);
}

mkdirSync(assets, { recursive: true });
writeFileSync(join(assets, "menu-bar-icon.png"), template(1));
writeFileSync(join(assets, "menu-bar-icon@2x.png"), template(2));

// iconutil wants every size in an .iconset; sips scales the 1024 px icon down to each.
const scratch = mkdtempSync(join(tmpdir(), "ultrasonics-icons-"));
try {
	const master = join(scratch, "icon-1024.png");
	writeFileSync(master, appIcon());
	const iconset = join(scratch, "ultrasonics.iconset");
	mkdirSync(iconset);
	for (const points of [16, 32, 128, 256, 512])
		for (const scale of [1, 2]) {
			const name = `icon_${points}x${points}${scale === 2 ? "@2x" : ""}.png`;
			const pixels = String(points * scale);
			run(["sips", "-z", pixels, pixels, master, "--out", join(iconset, name)]);
		}
	run(["iconutil", "-c", "icns", iconset, "-o", join(assets, "ultrasonics.icns")]);
} finally {
	rmSync(scratch, { recursive: true, force: true });
}
console.log(`Wrote ${assets}`);

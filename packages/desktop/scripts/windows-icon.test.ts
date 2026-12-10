import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ICON_SIZES, icoOf } from "./windows-icon.ts";

/** A PNG's signature and IHDR chunk, as far as `icoOf` reads, with `width` and `height`. */
function pngOf(width: number, height: number): Uint8Array<ArrayBuffer> {
	const png = new Uint8Array(33);
	png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	const view = new DataView(png.buffer);
	view.setUint32(8, 13);
	png.set([0x49, 0x48, 0x44, 0x52], 12);
	view.setUint32(16, width);
	view.setUint32(20, height);
	return png;
}

/** Each directory entry's written width and height, and the bytes it points at. */
function entriesOf(ico: Uint8Array) {
	const view = new DataView(ico.buffer, ico.byteOffset, ico.byteLength);
	return Array.from({ length: view.getUint16(4, true) }, (_, index) => {
		const entry = 6 + 16 * index;
		const size = view.getUint32(entry + 8, true);
		const offset = view.getUint32(entry + 12, true);
		return {
			side: [view.getUint8(entry), view.getUint8(entry + 1)],
			image: ico.slice(offset, offset + size),
		};
	});
}

test("each PNG becomes one image of the icon, a 256 px side written as 0", () => {
	const [small, odd, large] = [pngOf(16, 16), pngOf(180, 180), pngOf(256, 256)];

	const ico = icoOf([small, odd, large]);
	const view = new DataView(ico.buffer);

	expect([view.getUint16(0, true), view.getUint16(2, true)]).toEqual([0, 1]);
	expect(entriesOf(ico)).toEqual([
		{ side: [16, 16], image: small },
		{ side: [180, 180], image: odd },
		{ side: [0, 0], image: large },
	]);
});

test("a PNG larger than an icon can hold is refused", () => {
	expect(() => icoOf([pngOf(512, 512)])).toThrow();
});

test("the committed icon holds the mark at every size", () => {
	const ico = readFileSync(join(import.meta.dir, "..", "assets", "ultrasonics.ico"));
	expect(entriesOf(ico).map(({ side }) => side[0] || 256)).toEqual([...ICON_SIZES]);
});

import { expect, test } from "bun:test";
import { ICO_HEADER_BYTES, icoOf } from "./windows-icon.ts";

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

test.each([
	[180, 180],
	[256, 0],
])("a %i px PNG becomes a one-image icon whose entry says %i and holds it", (side, written) => {
	const png = pngOf(side, side);

	const ico = icoOf(png);
	const view = new DataView(ico.buffer);

	expect([view.getUint16(0, true), view.getUint16(2, true), view.getUint16(4, true)]).toEqual([
		0, 1, 1,
	]);
	expect([view.getUint8(6), view.getUint8(7)]).toEqual([written, written]);
	expect(view.getUint32(14, true)).toBe(png.byteLength);
	expect(view.getUint32(18, true)).toBe(ICO_HEADER_BYTES);
	expect(ico.slice(ICO_HEADER_BYTES)).toEqual(png);
});

test("a PNG larger than an icon can hold is refused", () => {
	expect(() => icoOf(pngOf(512, 512))).toThrow();
});

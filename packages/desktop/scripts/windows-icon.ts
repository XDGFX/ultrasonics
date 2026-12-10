/** The bytes before the image: the icon directory's header and its one entry. */
export const ICO_HEADER_BYTES = 6 + 16;

/**
 * An `.ico` holding one PNG image, which Windows has read since Vista, for `--windows-icon`. A side
 * of 256 is written as 0, as the format requires.
 */
export function icoOf(png: Uint8Array): Uint8Array<ArrayBuffer> {
	const header = new DataView(png.buffer, png.byteOffset, png.byteLength);
	// The IHDR chunk always comes first: width and height after the 8-byte signature and its own 8.
	const width = header.getUint32(16);
	const height = header.getUint32(20);
	if (width > 256 || height > 256)
		throw new Error(`An icon is at most 256 px; this is ${width} × ${height}`);
	const ico = new Uint8Array(ICO_HEADER_BYTES + png.byteLength);
	const view = new DataView(ico.buffer);
	view.setUint16(2, 1, true); // an icon, not a cursor
	view.setUint16(4, 1, true); // one image
	view.setUint8(6, width % 256);
	view.setUint8(7, height % 256);
	view.setUint16(10, 1, true); // colour planes
	view.setUint16(12, 32, true); // bits per pixel
	view.setUint32(14, png.byteLength, true);
	view.setUint32(18, ICO_HEADER_BYTES, true);
	ico.set(png, ICO_HEADER_BYTES);
	return ico;
}

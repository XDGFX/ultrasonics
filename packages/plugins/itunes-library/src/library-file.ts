import { open } from "node:fs/promises";
import { XmlError, XmlReader } from "./xml-reader.ts";

type Value = string | number | boolean;
/** A `dict`'s kept keys and their values; an `integer` that isn't one is kept as `NaN`. */
export type Fields = Partial<Record<string, Value>>;

/** A playlist's kept keys, with its Track IDs in order. */
export interface PlaylistRecord {
	fields: Fields;
	items: number[];
}

/** What the input keeps of a library file (spec #352, "Reading the file"). */
export interface Library {
	fields: Fields;
	/** Each track's kept keys, by its key in `Tracks`. */
	tracks: Map<string, Fields>;
	/** The playlists `wanted` kept, in file order. */
	playlists: PlaylistRecord[];
}

const kept = {
	top: new Set(["Library Persistent ID", "Music Folder"]),
	track: new Set([
		"Name",
		"Artist",
		"Album",
		"Year",
		"Total Time",
		"Location",
		"Track Type",
		"Persistent ID",
	]),
	playlist: new Set([
		"Name",
		"Description",
		"Playlist Persistent ID",
		"Master",
		"Distinguished Kind",
		"Folder",
		"Visible",
	]),
	item: new Set(["Track ID"]),
};

type Role = keyof typeof kept | "plist" | "tracks" | "playlists" | "items" | "skip";

interface Frame {
	element: string;
	role: Role;
	/** The key whose value comes next, in a `dict`. */
	key?: string | undefined;
	fields?: Fields;
}

const scalars = new Set(["key", "string", "integer", "real", "date", "data", "true", "false"]);

/** The file isn't a property list shaped like a library. */
export class NotALibrary extends Error {}

/**
 * Builds a `Library` from the reader's events, keeping only the keys in `kept` and dropping a
 * playlist's items as soon as `wanted` refuses it.
 */
class LibraryBuilder {
	readonly library: Library = { fields: {}, tracks: new Map(), playlists: [] };
	#stack: Frame[] = [];
	#text: string | undefined;
	#current: PlaylistRecord | undefined;
	#found = { top: false, tracks: false, playlists: false };

	constructor(private readonly wanted: (fields: Fields) => boolean) {}

	/** Fails unless the root `dict` held a `Tracks` `dict` and a `Playlists` `array`. */
	finish(): Library {
		const found = this.#found;
		if (!found.top || !found.tracks || !found.playlists) throw new NotALibrary();
		return this.library;
	}

	open(element: string): void {
		const parent = this.#stack.at(-1);
		if (parent === undefined) {
			if (element !== "plist") throw new NotALibrary();
			this.#stack.push({ element, role: "plist" });
			return;
		}
		if (scalars.has(parent.element)) throw new NotALibrary();
		if (element === "key") {
			if (parent.element !== "dict" || parent.key !== undefined) throw new NotALibrary();
			this.#text = "";
			this.#stack.push({ element, role: parent.role });
			return;
		}
		if (parent.element === "dict" && parent.key === undefined) throw new NotALibrary();
		if (scalars.has(element)) {
			const keep =
				parent.role in kept && kept[parent.role as keyof typeof kept].has(parent.key ?? "");
			this.#text = keep ? "" : undefined;
			this.#stack.push({ element, role: parent.role });
			return;
		}
		if (element !== "dict" && element !== "array") throw new NotALibrary();
		this.#stack.push({ element, role: this.#roleOf(element, parent), fields: {} });
	}

	#roleOf(element: string, parent: Frame): Role {
		const dict = element === "dict";
		switch (parent.role) {
			case "plist":
				if (!dict || this.#found.top) return "skip";
				this.#found.top = true;
				return "top";
			case "top":
				if (dict && parent.key === "Tracks" && !this.#found.tracks) {
					this.#found.tracks = true;
					return "tracks";
				}
				if (!dict && parent.key === "Playlists" && !this.#found.playlists) {
					this.#found.playlists = true;
					return "playlists";
				}
				return "skip";
			case "tracks":
				return dict ? "track" : "skip";
			case "playlists":
				if (!dict) return "skip";
				this.#current = { fields: {}, items: [] };
				return "playlist";
			case "playlist":
				return !dict && parent.key === "Playlist Items" && this.#current ? "items" : "skip";
			case "items":
				return dict ? "item" : "skip";
			default:
				return "skip";
		}
	}

	text(text: string): void {
		if (this.#text !== undefined) {
			this.#text += text;
			return;
		}
		const top = this.#stack.at(-1);
		if (top && !scalars.has(top.element) && text.trim() !== "") throw new NotALibrary();
	}

	close(): void {
		const frame = this.#stack.pop();
		const parent = this.#stack.at(-1);
		if (!frame || !parent) return;
		if (frame.element === "key") {
			// A track's key outlives the chunk it was read from.
			const key = this.#text ?? "";
			parent.key = parent.role === "tracks" ? detach(key) : key;
			this.#text = undefined;
			return;
		}
		const key = parent.key;
		parent.key = undefined;
		if (scalars.has(frame.element)) {
			const text = this.#text;
			this.#text = undefined;
			if (text !== undefined && key !== undefined && parent.fields) {
				parent.fields[key] = parseScalar(frame.element, text);
				this.#afterField(parent);
			}
			return;
		}
		this.#closeContainer(frame, key);
	}

	#afterField(frame: Frame): void {
		if (frame.role === "playlist" && this.#current && frame.fields) {
			this.#current.fields = frame.fields;
			if (!this.wanted(frame.fields)) this.#current = undefined;
		}
	}

	#closeContainer(frame: Frame, key: string | undefined): void {
		const fields = frame.fields ?? {};
		switch (frame.role) {
			case "top":
				this.library.fields = fields;
				return;
			case "track":
				if (key !== undefined) this.library.tracks.set(key, fields);
				return;
			case "item": {
				const id = fields["Track ID"];
				if (typeof id === "number" && this.#current) this.#current.items.push(id);
				return;
			}
			case "playlist": {
				const current = this.#current;
				this.#current = undefined;
				if (current && this.wanted(fields)) {
					this.library.playlists.push({ fields, items: current.items });
				}
			}
		}
	}
}

/**
 * A copy of `text` with storage of its own. A slice of a decoded chunk keeps the whole chunk
 * alive, so keeping slices would keep the file.
 */
function detach(text: string): string {
	return Buffer.from(text).toString();
}

function parseScalar(element: string, text: string): Value {
	switch (element) {
		case "integer":
			return /^\s*[+-]?\d+\s*$/.test(text) ? Number(text) : Number.NaN;
		case "true":
			return true;
		case "false":
			return false;
		default:
			return detach(text);
	}
}

const chunkSize = 1 << 16;

/**
 * Streams the library file, keeping the playlists `wanted` accepts. Throws the spec's failure
 * messages, so a broken file never gives a partial library.
 */
export async function readLibraryFile(
	file: string,
	wanted: (fields: Fields) => boolean,
): Promise<Library> {
	let handle: Awaited<ReturnType<typeof open>>;
	try {
		handle = await open(file);
	} catch (error) {
		throw openFailure(file, error);
	}
	const builder = new LibraryBuilder(wanted);
	const reader = new XmlReader({
		open: (name) => builder.open(name),
		close: () => builder.close(),
		text: (text) => builder.text(text),
	});
	try {
		if ((await handle.stat()).isDirectory()) throw folderFailure(file);
		const decoder = new TextDecoder("utf-8", { fatal: true });
		const decode = (bytes?: Uint8Array) => {
			try {
				return decoder.decode(bytes, { stream: bytes !== undefined });
			} catch {
				throw new XmlError(reader.line, "Bytes that aren't UTF-8");
			}
		};
		const bytes = new Uint8Array(chunkSize);
		for (;;) {
			const { bytesRead } = await readChunk(handle, bytes, file);
			if (bytesRead === 0) break;
			reader.write(decode(bytes.subarray(0, bytesRead)));
		}
		reader.write(decode());
		reader.end();
		return builder.finish();
	} catch (error) {
		if (error instanceof NotALibrary) {
			throw new Error(
				`${file} isn't a library or playlist exported from Music or iTunes as XML. A playlist exported as M3U is read by the local playlists input.`,
			);
		}
		if (error instanceof XmlError) {
			throw new Error(
				`${file} couldn't be read as XML near line ${error.line}. Export it from Music or iTunes again.`,
			);
		}
		throw error;
	} finally {
		await handle.close();
	}
}

async function readChunk(
	handle: Awaited<ReturnType<typeof open>>,
	bytes: Uint8Array,
	file: string,
): Promise<{ bytesRead: number }> {
	try {
		return await handle.read(bytes, 0, bytes.length, null);
	} catch (error) {
		throw openFailure(file, error);
	}
}

const folderFailure = (file: string) =>
	new Error(`${file} is a folder. Choose the .xml file you exported.`);

function openFailure(file: string, error: unknown): Error {
	const code = (error as NodeJS.ErrnoException).code;
	if (code === "ENOENT") return new Error(`The library file ${file} doesn't exist.`);
	if (code === "EISDIR") return folderFailure(file);
	return new Error(`Couldn't open the library file ${file} (${code}).`);
}

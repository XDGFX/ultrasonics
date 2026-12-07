/** What the reader reports, in document order. Attributes are read past. */
export interface XmlEvents {
	open(name: string): void;
	close(name: string): void;
	/** Character data inside the root element, entities decoded; one run may come in pieces. */
	text(text: string): void;
}

/** The input is not well-formed XML, or ends before its root element closes. */
export class XmlError extends Error {
	constructor(
		readonly line: number,
		detail: string,
	) {
		super(`${detail}, near line ${line}`);
	}
}

const namePattern = /^[A-Za-z_:][\w.:-]*/;
const attributesPattern = /^(?:\s+[A-Za-z_:][\w.:-]*\s*=\s*(?:"[^"<]*"|'[^'<]*'))*\s*$/;
const entityPattern = /&(?:#x([0-9A-Fa-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/g;
const namedEntities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
/** The longest reference `entityPattern` accepts, so a shorter tail may still be completed. */
const longestEntity = "&#1114111;".length;

/**
 * A streaming reader for the XML a property list is written in, without a DTD: the declaration,
 * the `DOCTYPE`, comments and processing instructions are read past, and nothing is fetched or
 * resolved. Text decodes the five named entities and character references; any other reference is
 * an error. It holds at most one unfinished tag or text run, never the document.
 */
export class XmlReader {
	#buffer = "";
	#line = 1;
	#stack: string[] = [];
	#rootClosed = false;

	constructor(private readonly events: XmlEvents) {}

	/** The line the reader has reached. */
	get line(): number {
		return this.#line;
	}

	write(chunk: string): void {
		this.#buffer += chunk;
		this.#consume(false);
	}

	/** Reads what is left, and fails unless the root element closed. */
	end(): void {
		this.#consume(true);
		if (this.#buffer !== "") this.#fail("The file ends inside a tag");
		if (!this.#rootClosed) this.#fail("The file ends before its root element closes");
	}

	#fail(detail: string): never {
		throw new XmlError(this.#line, detail);
	}

	#advance(consumed: string): void {
		for (let at = consumed.indexOf("\n"); at !== -1; at = consumed.indexOf("\n", at + 1)) {
			this.#line++;
		}
	}

	#consume(final: boolean): void {
		const buffer = this.#buffer;
		let start = 0;
		while (start < buffer.length) {
			const lt = buffer.indexOf("<", start);
			if (lt !== start) {
				const end = lt === -1 ? textCut(buffer, start, final) : lt;
				if (end === start) break;
				this.#text(buffer.slice(start, end));
				start = end;
				continue;
			}
			const end = this.#markupEnd(buffer, start);
			// An unfinished tag waits for the next chunk; at the end, `end()` reports it.
			if (end === -1) break;
			const markup = buffer.slice(start, end);
			this.#markup(markup);
			this.#advance(markup);
			start = end;
		}
		this.#buffer = buffer.slice(start);
	}

	/** Where the markup starting at `start` ends, or -1 when the buffer holds only part of it. */
	#markupEnd(buffer: string, start: number): number {
		const closer = (terminator: string, from: number) => {
			const at = buffer.indexOf(terminator, from);
			return at === -1 ? -1 : at + terminator.length;
		};
		if (buffer.startsWith("<!--", start)) return closer("-->", start + 4);
		if (buffer.startsWith("<![CDATA[", start)) return closer("]]>", start + 9);
		if (buffer.startsWith("<?", start)) return closer("?>", start + 2);
		if (buffer.startsWith("<!DOCTYPE", start)) return doctypeEnd(buffer, start);
		const gt = buffer.indexOf(">", start + 1);
		if (gt === -1) return -1;
		const tag = buffer.slice(start + 1, gt);
		if (!tag.includes('"') && !tag.includes("'")) {
			if (tag.includes("<")) this.#fail("A tag is not closed");
			return gt + 1;
		}
		let quote: string | undefined;
		for (let at = start + 1; at < buffer.length; at++) {
			const char = buffer[at];
			if (quote) {
				if (char === quote) quote = undefined;
			} else if (char === '"' || char === "'") {
				quote = char;
			} else if (char === ">") {
				return at + 1;
			} else if (char === "<") {
				this.#fail("A tag is not closed");
			}
		}
		return -1;
	}

	#markup(markup: string): void {
		if (markup.startsWith("<!--") || markup.startsWith("<?")) return;
		if (markup.startsWith("<!DOCTYPE")) {
			if (this.#stack.length > 0 || this.#rootClosed) this.#fail("A DOCTYPE inside the document");
			return;
		}
		if (markup.startsWith("<![CDATA[")) {
			this.#characters(markup.slice(9, -3));
			return;
		}
		if (markup.startsWith("</")) {
			const name = markup.slice(2, -1).trimEnd();
			if (this.#stack.at(-1) !== name) this.#fail(`An unexpected </${name}>`);
			this.#stack.pop();
			if (this.#stack.length === 0) this.#rootClosed = true;
			this.events.close(name);
			return;
		}
		const selfClosing = markup.endsWith("/>");
		const inner = markup.slice(1, selfClosing ? -2 : -1);
		const name = namePattern.exec(inner)?.[0];
		if (!name || !attributesPattern.test(inner.slice(name.length))) this.#fail("A malformed tag");
		if (this.#rootClosed) this.#fail("A second root element");
		this.#stack.push(name);
		this.events.open(name);
		if (selfClosing) {
			this.#stack.pop();
			if (this.#stack.length === 0) this.#rootClosed = true;
			this.events.close(name);
		}
	}

	#text(raw: string): void {
		this.#characters(decodeEntities(raw, () => this.#fail("An unknown or malformed reference")));
		this.#advance(raw);
	}

	#characters(text: string): void {
		if (this.#stack.length > 0) {
			this.events.text(text);
		} else if (text.trim() !== "") {
			this.#fail("Text outside the root element");
		}
	}
}

/** The end of a text run that may be read now: up to a reference the next chunk may complete. */
function textCut(buffer: string, start: number, final: boolean): number {
	if (final) return buffer.length;
	const amp = buffer.lastIndexOf("&");
	if (amp < start || buffer.indexOf(";", amp) !== -1) return buffer.length;
	return buffer.length - amp > longestEntity ? buffer.length : amp;
}

/** Where a `DOCTYPE` ends, past any internal subset in brackets and quoted literals. */
function doctypeEnd(buffer: string, start: number): number {
	let quote: string | undefined;
	let depth = 0;
	for (let at = start + 9; at < buffer.length; at++) {
		const char = buffer[at];
		if (quote) {
			if (char === quote) quote = undefined;
		} else if (char === '"' || char === "'") {
			quote = char;
		} else if (char === "[") {
			depth++;
		} else if (char === "]") {
			depth--;
		} else if (char === ">" && depth <= 0) {
			return at + 1;
		}
	}
	return -1;
}

function decodeEntities(raw: string, fail: () => never): string {
	if (!raw.includes("&")) return raw;
	let decoded = "";
	let last = 0;
	for (const match of raw.matchAll(entityPattern)) {
		const before = raw.slice(last, match.index);
		if (before.includes("&")) fail();
		const [, hex, decimal, named] = match;
		decoded += before + (named ? namedEntities[named] : character(hex, decimal, fail));
		last = match.index + match[0].length;
	}
	const rest = raw.slice(last);
	if (rest.includes("&")) fail();
	return decoded + rest;
}

function character(hex: string | undefined, decimal: string | undefined, fail: () => never) {
	const code = hex ? Number.parseInt(hex, 16) : Number(decimal);
	const surrogate = code >= 0xd800 && code <= 0xdfff;
	if (code === 0 || code > 0x10ffff || surrogate) fail();
	return String.fromCodePoint(code);
}

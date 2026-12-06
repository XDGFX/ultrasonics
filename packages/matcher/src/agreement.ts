import type { Song } from "@ultrasonics/plugin-sdk";
import { artistNames, coreTitle, normalise, normaliseName, parseTitle } from "./normalise.ts";
import { romanisations, romanise, spellingKey } from "./romanise.ts";
import { byLength, containsWords, opens, similarity } from "./similarity.ts";

/**
 * The fields the matcher weighs. `match` weighs the first three; `bestMatch`'s medium band adds
 * album and year, which cost pairwise recall because one recording on two releases differs in
 * both by design (#132).
 */
export const pairwiseFields = ["title", "artist", "length"] as const;
export const fields = [...pairwiseFields, "album", "year"] as const;
export type Field = (typeof fields)[number];

/**
 * How far two songs agree on each field, as discrete levels (Fellegi–Sunter's comparison vector).
 * Similarity levels are lower bounds and length levels upper bounds on the gap; `missing` means
 * one side lacks the field and weighs nothing.
 */
export type Agreement = Record<Field, string>;

/** The widest gap in length two sides of one recording may show; past it, they never match. */
export const lengthVetoMs = 30_000;

/** The score of a title that opens the other, or an artist credit inside the other, short of an equal one. */
export const partScore = 0.9;

/** Letters in any script but Latin, read after NFKC, so `Что` and `譚詠麟` count and `é` doesn't. */
export const nonLatin = /(?![\p{Script=Latin}])\p{L}/u;

/** Folds every script to Latin letters (`romanise`), then the matcher's own folding. */
function fold(text: string): string {
	return normaliseName(romanise(text));
}

/** As `fold`, once for each common romanisation. */
const readings = (text: string): string[] => romanisations(text).map(normaliseName);

/** Symbols alone are too few to be near one another, so they agree exactly or not at all (#162). */
function nameSimilarity(a: string, b: string): number {
	const symbolic = (text: string) => normalise(text) === "";
	return symbolic(a) || symbolic(b) ? Number(a === b) : similarity(a, b);
}

/** any-ascii spaces some scripts syllable by syllable, so folded text is compared unspaced. */
const squash = (text: string) => text.replace(/ /g, "");

const cyrillic = /\p{Script=Cyrillic}/u;

/** Two folded names compared unspaced, and by `spellingKey`. */
function romanisedSimilarity(a: string, b: string, fromCyrillic: boolean): number {
	const [left, right] = [spellingKey(a, fromCyrillic), spellingKey(b, fromCyrillic)];
	const keyed = left === "" || right === "" ? 0 : similarity(left, right);
	return Math.max(nameSimilarity(squash(a), squash(b)), keyed);
}

const reversed = (name: string) => name.split(" ").reverse().join(" ");

/** As `romanisedSimilarity`, either name also read in the other order, as Japanese names put the family first. */
const eitherOrderSimilarity = (a: string, b: string, fromCyrillic: boolean): number =>
	Math.max(
		romanisedSimilarity(a, b, fromCyrillic),
		romanisedSimilarity(reversed(a), b, fromCyrillic),
		romanisedSimilarity(a, reversed(b), fromCyrillic),
	);

/** The best `score` over every pairing of one side's readings with the other's. */
function bestOverReadings<T>(
	left: readonly T[],
	right: readonly T[],
	score: (l: T, r: T) => number,
): number {
	return Math.max(...left.flatMap((l) => right.map((r) => score(l, r))));
}

// `match-index.ts` bounds this and `artistSimilarity` from above; a change here must keep its bounds sound.
export function titleSimilarity(a: Song, b: Song): number {
	const [left, right] = [coreTitle(a.title), coreTitle(b.title)];
	const plain = Math.max(nameSimilarity(left, right), opens(left, right) ? partScore : 0);
	if (!nonLatin.test(a.title) && !nonLatin.test(b.title)) return plain;
	const fromCyrillic = cyrillic.test(`${a.title} ${b.title}`);
	const romanised = bestOverReadings(readings(left), readings(right), (l, r) =>
		Math.max(romanisedSimilarity(l, r, fromCyrillic), opens(l, r) ? partScore : 0),
	);
	return Math.max(plain, romanised);
}

/** How well the shorter list is found in the longer, so a guest on one side only costs nothing. */
function listSimilarity(
	left: readonly string[],
	right: readonly string[],
	compare: (a: string, b: string) => number = nameSimilarity,
): number {
	const [fewer, more] = byLength(left, right);
	if (fewer.length === 0) return 0;
	const found = fewer.map((name) => Math.max(...more.map((other) => compare(name, other))));
	const listed = found.reduce((sum, s) => sum + s, 0) / fewer.length;
	return Math.max(listed, containsWords(fewer.join(" "), more.join(" ")) ? partScore : 0);
}

export function artistSimilarity(a: Song, b: Song): number {
	const plain = listSimilarity(artistNames(a.artists), artistNames(b.artists));
	const joined = `${a.artists.join(" ")} ${b.artists.join(" ")}`;
	if (!nonLatin.test(joined)) return plain;
	const fromCyrillic = cyrillic.test(joined);
	const romanised = bestOverReadings(romanisedArtists(a), romanisedArtists(b), (left, right) =>
		listSimilarity(left, right, (x, y) => eitherOrderSimilarity(x, y, fromCyrillic)),
	);
	return Math.max(plain, romanised);
}

/** The song's artist names in Latin letters, once for each common romanisation. */
function romanisedArtists(song: Song): string[][] {
	const each = song.artists.map(romanisations);
	const count = Math.max(1, ...each.map((r) => r.length));
	return Array.from({ length: count }, (_, i) => artistNames(each.map((r) => r[i] ?? r[0] ?? "")));
}

export function lengthGapMs(a: Song, b: Song): number | undefined {
	return a.durationMs === undefined || b.durationMs === undefined
		? undefined
		: Math.abs(a.durationMs - b.durationMs);
}

export const yearOf = (date: string | undefined): number | undefined =>
	date === undefined ? undefined : Number(date.slice(0, 4));

/** Each similarity level and the least similarity that reaches it; below the last is `below`. */
export const similarityLevels = [
	["equal", 0.999],
	["0.9", 0.9],
	["0.75", 0.75],
	["0.5", 0.5],
] as const;

const similarityLevel = (s: number) =>
	similarityLevels.find(([, least]) => s >= least)?.[0] ?? "below";

/** Each length level and the widest gap it covers; past the last is `over`, which is vetoed. */
export const lengthLevels = [
	["1s", 1000],
	["3s", 3000],
	["10s", 10_000],
	["30s", lengthVetoMs],
] as const;

export function lengthLevel(gap: number | undefined): string {
	if (gap === undefined) return "missing";
	return lengthLevels.find(([, widest]) => gap <= widest)?.[0] ?? "over";
}

function albumLevel(a: Song, b: Song): string {
	if (a.album === undefined || b.album === undefined) return "missing";
	const core = (album: string) => fold(parseTitle(album).core);
	const s = similarity(core(a.album), core(b.album));
	return s >= 0.999 ? "equal" : s >= 0.7 ? "0.7" : "other";
}

function yearLevel(a: Song, b: Song): string {
	const [left, right] = [yearOf(a.date), yearOf(b.date)];
	if (left === undefined || right === undefined) return "missing";
	const gap = Math.abs(left - right);
	return gap === 0 ? "0" : gap <= 2 ? "1-2" : gap <= 9 ? "3-9" : "10+";
}

export function agreement(a: Song, b: Song): Agreement {
	return {
		title: similarityLevel(titleSimilarity(a, b)),
		artist: similarityLevel(artistSimilarity(a, b)),
		length: lengthLevel(lengthGapMs(a, b)),
		album: albumLevel(a, b),
		year: yearLevel(a, b),
	};
}

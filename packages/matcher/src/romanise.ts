import anyAscii from "any-ascii";
import { normalise } from "./normalise.ts";

/**
 * Text in Latin letters, so a name written in two scripts can be compared: kana by Hepburn, hangul
 * by Revised Romanisation, and everything else by the any-ascii table, which reads each kana and
 * hangul letter alone and so misses the contracted sounds and final consonants services write.
 */
export function romanise(text: string): string {
	const romanised = text
		.normalize("NFKC")
		.replace(/[\p{Script=Hiragana}\p{Script=Katakana}ー]+/gu, hepburn)
		.replace(/[가-힣]+/g, revisedRomanisation)
		.replace(/ё/g, "yo")
		.replace(/Ё/g, "Yo");
	return anyAscii(romanised);
}

/** Each common romanisation of `text`: `romanise`'s, and where it has a Cyrillic ё, one reading it e. */
export function romanisations(text: string): string[] {
	if (!/[ёЁ]/.test(text)) return [romanise(text)];
	return [romanise(text), romanise(text.replace(/ё/g, "е").replace(/Ё/g, "Е"))];
}

/**
 * A romanised name with the spellings that romanisation systems differ on made one, so that
 * `Shōnen` and `Shounen` are the same key: long and doubled letters are written once. For a name
 * romanised from Cyrillic, j, kh and zh are also read y, h and z, so `Majskij` is `Mayskiy`; in
 * pinyin or Revised Romanisation those letters tell names apart.
 */
export function spellingKey(text: string, fromCyrillic: boolean): string {
	const key = normalise(text).replace(/ /g, "");
	const read = fromCyrillic ? key.replace(/kh/g, "h").replace(/zh/g, "z").replace(/j/g, "y") : key;
	return read.replace(/ou/g, "o").replace(/(.)\1+/g, "$1");
}

/** Each katakana's Hepburn reading; hiragana are read by their katakana. */
const kana: Readonly<Record<string, string>> = {
	...syllables("アイウエオ", ["a", "i", "u", "e", "o"]),
	...syllables("カキクケコ", ["ka", "ki", "ku", "ke", "ko"]),
	...syllables("ガギグゲゴ", ["ga", "gi", "gu", "ge", "go"]),
	...syllables("サシスセソ", ["sa", "shi", "su", "se", "so"]),
	...syllables("ザジズゼゾ", ["za", "ji", "zu", "ze", "zo"]),
	...syllables("タチツテト", ["ta", "chi", "tsu", "te", "to"]),
	...syllables("ダヂヅデド", ["da", "ji", "zu", "de", "do"]),
	...syllables("ナニヌネノ", ["na", "ni", "nu", "ne", "no"]),
	...syllables("ハヒフヘホ", ["ha", "hi", "fu", "he", "ho"]),
	...syllables("バビブベボ", ["ba", "bi", "bu", "be", "bo"]),
	...syllables("パピプペポ", ["pa", "pi", "pu", "pe", "po"]),
	...syllables("マミムメモ", ["ma", "mi", "mu", "me", "mo"]),
	...syllables("ヤユヨ", ["ya", "yu", "yo"]),
	...syllables("ラリルレロ", ["ra", "ri", "ru", "re", "ro"]),
	...syllables("ワヰヱヲ", ["wa", "i", "e", "o"]),
	...syllables("ンヴヵヶヮ", ["n", "vu", "ka", "ke", "wa"]),
	...syllables("ヷヸヹヺ", ["va", "vi", "ve", "vo"]),
};

/** Marks that repeat the syllable before them, the second voiced: いすゞ is isuzu. */
const repeatMarks = new Set(["ゝ", "ヽ"]);
const voicedRepeatMarks = new Set(["ゞ", "ヾ"]);

const voicedOnset: Readonly<Record<string, string>> = { k: "g", s: "z", t: "d", h: "b", f: "b" };

const voiced = (reading: string): string =>
	reading
		.replace(/^(?:sh|ch)/, "j")
		.replace(/^ts/, "z")
		.replace(/^[ksthf]/, (onset) => voicedOnset[onset] ?? onset);

function syllables(letters: string, readings: readonly string[]): Record<string, string> {
	return Object.fromEntries([...letters].map((letter, i) => [letter, readings[i] ?? ""]));
}

/** Small ya, yu and yo, which contract the i before them: キャ is kya, シャ sha. */
const smallY: Readonly<Record<string, string>> = { ャ: "a", ュ: "u", ョ: "o" };
/** Small vowels, which replace the vowel before them: ファ is fa, ティ ti. */
const smallVowel: Readonly<Record<string, string>> = {
	ァ: "a",
	ィ: "i",
	ゥ: "u",
	ェ: "e",
	ォ: "o",
};

const hiraganaToKatakana = 0x60;

const toKatakana = (letter: string): string => {
	const code = letter.codePointAt(0) ?? 0;
	return code >= 0x3041 && code <= 0x3096
		? String.fromCodePoint(code + hiraganaToKatakana)
		: letter;
};

function hepburn(run: string): string {
	let out = "";
	let previous = "";
	let previousReading = "";
	/** After a small tsu, which doubles the consonant that follows: マッチ is matchi. */
	let doubling = false;
	for (const letter of [...run].map(toKatakana)) {
		const contracted = smallY[letter];
		const vowel = smallVowel[letter];
		const glide = previous === "ウ" ? "w" : previous === "イ" ? "y" : "";
		if (letter === "ッ") doubling = true;
		else if (letter === "ー") out += /[aeiou]$/.exec(out)?.[0] ?? "";
		else if (contracted !== undefined)
			out = /(?:sh|ch|j)i$/.test(out)
				? `${out.slice(0, -1)}${contracted}`
				: `${out.slice(0, -1)}y${contracted}`;
		else if (vowel !== undefined) out = `${out.slice(0, -1)}${glide}${vowel}`;
		else if (repeatMarks.has(letter)) out += previousReading;
		else if (voicedRepeatMarks.has(letter)) out += voiced(previousReading);
		else {
			const reading = kana[letter] ?? "";
			previousReading = reading;
			const doubled = reading.startsWith("ch") ? "t" : (reading[0] ?? "");
			out += doubling && /^[^aeiou]/.test(reading) ? `${doubled}${reading}` : reading;
			doubling = false;
		}
		previous = letter;
	}
	return out;
}

const initials = [
	"g",
	"kk",
	"n",
	"d",
	"tt",
	"r",
	"m",
	"b",
	"pp",
	"s",
	"ss",
	"",
	"j",
	"jj",
	"ch",
	"k",
	"t",
	"p",
	"h",
];
const vowels = [
	"a",
	"ae",
	"ya",
	"yae",
	"eo",
	"e",
	"yeo",
	"ye",
	"o",
	"wa",
	"wae",
	"oe",
	"yo",
	"u",
	"wo",
	"we",
	"wi",
	"yu",
	"eu",
	"ui",
	"i",
];
/** Each final consonant before another consonant or at the end of a word. */
const finals = [
	"",
	"k",
	"k",
	"k",
	"n",
	"n",
	"n",
	"t",
	"l",
	"k",
	"m",
	"l",
	"l",
	"l",
	"p",
	"l",
	"m",
	"p",
	"p",
	"t",
	"t",
	"ng",
	"t",
	"t",
	"k",
	"t",
	"p",
	"t",
];
/** Each final consonant carried on to a following vowel, as in 속으로, sogeuro. */
const carried = [
	"",
	"g",
	"kk",
	"ks",
	"n",
	"nj",
	"n",
	"d",
	"r",
	"lg",
	"lm",
	"lb",
	"ls",
	"lt",
	"lp",
	"r",
	"m",
	"b",
	"ps",
	"s",
	"ss",
	"ng",
	"j",
	"ch",
	"k",
	"t",
	"p",
	"",
];

const silentInitial = 11;
const initialR = 5;
const finalL = 8;
const vowelI = 20;
/** Finals read j and ch before 이, as in 같이, gachi. */
const palatalised: Readonly<Record<number, string>> = { 7: "j", 25: "ch", 13: "lch" };

function revisedRomanisation(run: string): string {
	const jamo = [...run].map((syllable) => {
		const index = (syllable.codePointAt(0) ?? 0) - 0xac00;
		return {
			initial: Math.floor(index / 588),
			vowel: Math.floor((index % 588) / 28),
			final: index % 28,
		};
	});
	return jamo
		.map(({ initial, vowel, final }, i) => {
			const previous = jamo[i - 1];
			const next = jamo[i + 1];
			let onset = initials[initial] ?? "";
			if (initial === initialR && previous?.final === finalL) onset = "l";
			let coda = finals[final] ?? "";
			if (next?.initial === silentInitial)
				coda = (next.vowel === vowelI ? palatalised[final] : undefined) ?? carried[final] ?? "";
			return `${onset}${vowels[vowel] ?? ""}${coda}`;
		})
		.join("");
}

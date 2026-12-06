import { describe, expect, test } from "bun:test";
import { romanisations, romanise, spellingKey } from "./romanise.ts";

describe("romanise", () => {
	test.each([
		["さくら", "sakura"],
		["しょうねん", "shounen"],
		["チョコレート", "chokoreeto"],
		["いっしょ", "issho"],
		["マッチ", "matchi"],
		["ファイル", "fairu"],
		["ヴァイオリン", "vaiorin"],
		["ウィンター", "wintaa"],
		["イェス", "yesu"],
		["ヴェ", "ve"],
		["こゝろ", "kokoro"],
		["いすゞ", "isuzu"],
		["ｻｸﾗ", "sakura"],
	])("reads the kana %p by Hepburn as %p", (kana, romaji) => {
		expect(romanise(kana)).toBe(romaji);
	});

	test.each([
		["별빛", "byeolbit"],
		["기억", "gieok"],
		["하늘", "haneul"],
		["아래서", "araeseo"],
		["속으로", "sogeuro"],
		["걸어요", "georeoyo"],
		["같이", "gachi"],
		["굳이", "guji"],
		["빨리", "ppalli"],
		["좋아", "joa"],
	])("reads the hangul %p by Revised Romanisation as %p", (hangul, romanised) => {
		expect(romanise(hangul)).toBe(romanised);
	});

	test("carries no consonant across a space", () => {
		expect(romanise("기억 안나")).toBe("gieok anna");
	});

	test.each([
		["Ёлка", "Yolka"],
		["Поёт", "Poyot"],
	])("reads the Cyrillic yo in %p as %p", (cyrillic, romanised) => {
		expect(romanise(cyrillic)).toBe(romanised);
	});

	test("offers the Cyrillic yo read as e too, as Пугачёва is Pugacheva", () => {
		expect(romanisations("Пугачёва")).toEqual(["Pugachyova", "Pugacheva"]);
		expect(romanisations("Земфира")).toEqual(["Zemfira"]);
	});

	test("leaves Latin text and the scripts it has no rule for to any-ascii", () => {
		expect(romanise("Café 月亮 Жизнь")).toBe("Cafe YueLiang Zhizn'");
	});
});

describe("spellingKey", () => {
	test.each([
		["Shōnen", "shounen"],
		["Issho", "isshou"],
	])("gives %p and %p, two spellings of one name, the same key", (left, right) => {
		expect(spellingKey(left, false)).toBe(spellingKey(right, false));
	});

	test.each([
		["Majskij", "mayskiy"],
		["Hrustalny", "khrustalnyy"],
		["Dozhd", "dozd"],
	])("gives %p and %p the same key when romanised from Cyrillic", (left, right) => {
		expect(spellingKey(left, true)).toBe(spellingKey(right, true));
		expect(spellingKey(left, false)).not.toBe(spellingKey(right, false));
	});

	test.each([
		["sakura", "sakuma"],
		["kimi", "kami"],
	])("keeps %p and %p apart", (left, right) => {
		expect(spellingKey(left, true)).not.toBe(spellingKey(right, true));
	});
});

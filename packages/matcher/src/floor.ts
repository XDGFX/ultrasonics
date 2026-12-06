import type { Floor } from "./harness.ts";

/**
 * The held-out figures the rebuilt matcher reached (#132), as successes over n. CI fails when a
 * change falls below any of them, or rises above the lookalike ceiling. Raise a value in the
 * change that earns it; lowering one needs Cal's sign-off.
 */
export const floor: Floor = {
	recall: 529 / 659,
	"recall: plain": 510 / 632,
	"recall: remaster": 14 / 22,
	"recall: clean-explicit": 5 / 5,
	"recall: latin": 354 / 408,
	"recall: same-non-latin": 140 / 181,
	"recall: cross-script": 35 / 70,
	"rejection: cover": 73 / 73,
	"rejection: live": 72 / 77,
	"rejection: edit": 84 / 86,
	"rejection: remix": 62 / 86,
	"rejection: re-recording": 62 / 83,
	"rejection: same-title": 75 / 75,
	precision: 529 / 581,
	"bestMatch: picks the original": 185 / 223,
	"bestMatch: picks the lookalike": 2 / 223,
	"bestMatch, lookalike only: picks nothing": 183 / 223,
};

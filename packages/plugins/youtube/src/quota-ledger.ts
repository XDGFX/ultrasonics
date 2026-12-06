import type { Database } from "bun:sqlite";
import type { QuotaBucket } from "./youtube-client.ts";

/**
 * What the output lets itself spend in a Pacific day. 9,000 of the 10,000 units leaves 1,000 for
 * reads, the YouTube input's among them (spec #262, decision 3).
 */
export const dailyCaps = { searches: 100, writeUnits: 9_000 } as const;

/** What one `playlists.insert`, `playlistItems.insert` or `playlistItems.delete` costs. */
export const writeCost = 50;

/** Google resets every quota at midnight here. */
const quotaTimeZone = "America/Los_Angeles";

const pacificDay = new Intl.DateTimeFormat("en-CA", {
	timeZone: quotaTimeZone,
	year: "numeric",
	month: "2-digit",
	day: "2-digit",
});

/** The quota day `ms` falls in, as `YYYY-MM-DD`, which sorts as the days do. */
export function quotaDay(ms: number): string {
	return pacificDay.format(new Date(ms));
}

interface QuotaRow {
	searches: number;
	write_units: number;
	searches_exhausted: number;
	units_exhausted: number;
}

const noSpending: QuotaRow = {
	searches: 0,
	write_units: 0,
	searches_exhausted: 0,
	units_exhausted: 0,
};

/**
 * The account's count of what the output spent today, kept in the store so every applet and every
 * run shares it, and written as each request is sent (spec #262, "The quota ledger"). The day is
 * worked out afresh for each request, so a run that crosses midnight Pacific starts a new one.
 */
export class QuotaLedger {
	readonly #db: Database;
	readonly #now: () => number;

	constructor(db: Database, now: () => number) {
		this.#db = db;
		this.#now = now;
		this.#db.run("DELETE FROM quota WHERE day < ?", [this.#day()]);
	}

	/**
	 * Counts a write of `cost` units and answers `true`, when today has room for it with `headroom`
	 * units to spare after it and Google hasn't refused one; answers `false` and counts nothing
	 * otherwise. Check and count are one transaction, so two applets can't both take the last room.
	 */
	reserveWrite(cost: number, headroom = 0): boolean {
		return this.#db
			.transaction(() => {
				const day = this.#day();
				const row = this.#row(day);
				if (row.units_exhausted || row.write_units + cost + headroom > dailyCaps.writeUnits) {
					return false;
				}
				this.#db.run(
					`INSERT INTO quota (day, write_units) VALUES (?, ?)
					ON CONFLICT (day) DO UPDATE SET write_units = write_units + excluded.write_units`,
					[day, cost],
				);
				return true;
			})
			.immediate();
	}

	/**
	 * Counts a search and answers `true`, when today has one left and Google has refused neither
	 * bucket; answers `false` and counts nothing otherwise. A search is followed by a `videos.list`,
	 * so once the units are gone nothing is searched either.
	 */
	reserveSearch(): boolean {
		return this.#db
			.transaction(() => {
				const day = this.#day();
				const row = this.#row(day);
				if (row.searches_exhausted || row.units_exhausted || row.searches >= dailyCaps.searches) {
					return false;
				}
				this.#db.run(
					`INSERT INTO quota (day, searches) VALUES (?, 1)
					ON CONFLICT (day) DO UPDATE SET searches = searches + 1`,
					[day],
				);
				return true;
			})
			.immediate();
	}

	/** Records that Google refused a request for want of `bucket`'s quota, for the rest of today. */
	exhaust(bucket: QuotaBucket): void {
		const column = bucket === "search" ? "searches_exhausted" : "units_exhausted";
		this.#db.run(
			`INSERT INTO quota (day, ${column}) VALUES (?, 1)
			ON CONFLICT (day) DO UPDATE SET ${column} = 1`,
			[this.#day()],
		);
	}

	/** Whether Google has refused a request for want of units today: then nothing more is sent. */
	unitsExhausted(): boolean {
		return this.#row(this.#day()).units_exhausted !== 0;
	}

	/** The write units counted today. */
	writeUnits(): number {
		return this.#row(this.#day()).write_units;
	}

	/** The searches counted today. */
	searches(): number {
		return this.#row(this.#day()).searches;
	}

	#day(): string {
		return quotaDay(this.#now());
	}

	#row(day: string): QuotaRow {
		return (
			this.#db
				.query<QuotaRow, [string]>(
					"SELECT searches, write_units, searches_exhausted, units_exhausted FROM quota WHERE day = ?",
				)
				.get(day) ?? noSpending
		);
	}
}

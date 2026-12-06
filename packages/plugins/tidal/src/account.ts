import { z } from "zod";
import type { TidalClient } from "./tidal-client.ts";

const Me = z.object({ data: z.object({ attributes: z.object({ country: z.string().min(1) }) }) });

/**
 * The account's country, which Tidal restricts lookups and search to (spec #265, decision 6). Only
 * `country` is parsed: nothing else in the answer is kept or logged.
 */
export async function accountCountry(client: TidalClient): Promise<string> {
	return (await client.get(Me, "/users/me")).data.attributes.country;
}

/** A playlist resource, as much of it as is read. */
export const PlaylistResource = z.object({
	id: z.string().min(1),
	attributes: z.object({ name: z.string(), description: z.string().nullish() }),
});
export type PlaylistResource = z.output<typeof PlaylistResource>;

/**
 * The playlists the user created or collaborates on, merged by id in first-seen order. Two lists,
 * because the document combines supplied filters with AND.
 */
export async function ownedAndCollaborative(
	client: TidalClient,
	countryCode: string,
): Promise<PlaylistResource[]> {
	const playlists = new Map<string, PlaylistResource>();
	for (const filter of ["filter[owners.id]", "filter[collaborators.id]"]) {
		const { data } = await client.all("/playlists", { [filter]: "me", countryCode });
		for (const raw of data) {
			const parsed = PlaylistResource.safeParse(raw);
			if (parsed.success && !playlists.has(parsed.data.id)) {
				playlists.set(parsed.data.id, parsed.data);
			}
		}
	}
	return [...playlists.values()];
}

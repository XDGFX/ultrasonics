import { z } from "zod";
import { pageSize, type SpotifyClient } from "./spotify-client.ts";

const Me = z.object({ id: z.string() });

/** A playlist as `GET /me/playlists` lists it. */
const ListedPlaylist = z.object({
	id: z.string(),
	name: z.string(),
	description: z.string().nullish(),
	collaborative: z.boolean().nullish(),
	owner: z.object({ id: z.string() }).nullish(),
});
export type ListedPlaylist = z.output<typeof ListedPlaylist>;

/**
 * The playlists the user owns or collaborates on, in Spotify's order, and how many more they only
 * follow. Development mode reads and writes no others (spec #136).
 */
export async function ownedAndCollaborative(
	client: SpotifyClient,
): Promise<{ playlists: ListedPlaylist[]; followed: number }> {
	const me = await client.get(Me, "/me");
	const listed = (await client.all("/me/playlists", { limit: pageSize })).flatMap((raw) => {
		const parsed = ListedPlaylist.safeParse(raw);
		return parsed.success ? [parsed.data] : [];
	});
	const playlists = listed.filter(
		(playlist) => playlist.owner?.id === me.id || playlist.collaborative === true,
	);
	return { playlists, followed: listed.length - playlists.length };
}

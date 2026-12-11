import { isAbsolutePath } from "@ultrasonics/plugin-local-playlists/path-mapping";
import { withMeta } from "@ultrasonics/plugin-sdk";
import { z } from "zod";

/** What the `inputs` component reads (spec #352, "Instance settings"). */
export const inputSettings = z.object({
	file: withMeta(
		z
			.string()
			.trim()
			.min(1, "Choose the library file you exported")
			.refine(isAbsolutePath, "Expected an absolute path, such as /itunes/Library.xml"),
		{
			title: "library file",
			description:
				"The library or playlist you exported from Music or iTunes as XML: its full path on the computer running ultrasonics, or inside the container in Docker.",
			placeholder: "/itunes/Library.xml",
		},
	),
	filter: withMeta(z.string().optional(), {
		title: "only these playlists",
		description: "Comma-separated names. * matches anything, ? one character. Case doesn't matter.",
		placeholder: "rock*, chill?",
	}),
});
export type InputSettings = z.output<typeof inputSettings>;

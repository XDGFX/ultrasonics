import { isAbsolute } from "node:path";
import { withMeta } from "@ultrasonics/plugin-sdk";
import { z } from "zod";

/** Where the `outputs` component copies playlists to (spec #344, "Instance settings"). */
export const outputSettings = z.object({
	dir: withMeta(
		z
			.string()
			.trim()
			.min(1, "Choose the folder to export into")
			.refine(isAbsolute, "Expected an absolute path, such as /export"),
		{
			title: "export folder",
			description:
				"The folder to copy your playlists into: its full path on the computer running ultrasonics, or inside the container in Docker. It must already exist. Each playlist gets a folder of its own here.",
			placeholder: "/export",
			warning:
				"Songs that leave a playlist are removed from its folder. Nothing this output didn't put there is touched.",
		},
	),
});
export type OutputSettings = z.output<typeof outputSettings>;

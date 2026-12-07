import { withMeta } from "@ultrasonics/plugin-sdk";
import { z } from "zod";

/** Why `value` can't be sent to, or `undefined` when it can (spec #341, "Instance settings"). */
function addressProblem(value: string): string | undefined {
	if (value === "") {
		return "Enter the address to send to, such as http://192.168.1.10:9000/hooks/ultrasonics";
	}
	const url = URL.parse(value);
	if (url === null || (url.protocol !== "http:" && url.protocol !== "https:")) {
		return "Expected an address starting http:// or https://";
	}
	if (url.username !== "" || url.password !== "") {
		return "Leave the username and password out of the address";
	}
	return undefined;
}

/** What the `outputs` component sends to. Any host is accepted, private and loopback included. */
export const outputSettings = z.object({
	url: withMeta(
		z
			.string()
			.trim()
			.superRefine((value, ctx) => {
				const message = addressProblem(value);
				if (message !== undefined) ctx.addIssue({ code: "custom", message });
			}),
		{
			title: "address",
			description:
				"Each run's playlists are sent here as JSON, signed with this plugin's signing secret. The plugin's page shows what is sent.",
			placeholder: "http://192.168.1.10:9000/hooks/ultrasonics",
		},
	),
});

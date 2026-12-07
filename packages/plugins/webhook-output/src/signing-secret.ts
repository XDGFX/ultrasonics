import { withMeta } from "@ultrasonics/plugin-sdk";
import { z } from "zod";

/**
 * The `webhook-output` grant's one field (spec #341, "The signing secret"). Spaces at either end
 * are refused rather than trimmed, since a trimmed secret would no longer match the receiver's copy.
 */
export const signingFields = z.object({
	signingSecret: withMeta(
		z
			.string()
			.min(16, "Use at least 16 characters")
			.refine((value) => value.trim() === value, "Remove the spaces at the start or end"),
		{
			title: "signing secret",
			description:
				"Any long random text, such as one your password manager makes. Your receiver checks each request with the same text. It is stored encrypted and never shown again.",
			secret: true,
		},
	),
});
export type SigningGrant = z.output<typeof signingFields>;

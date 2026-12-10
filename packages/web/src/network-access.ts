/** Each choice's words: its name, for the row and the panel, and the panel's sentence for it. */
export const networkAccessChoices = [
	{
		open: false,
		label: "this computer only",
		help: "only a browser on this computer can open ultrasonics.",
	},
	{
		open: true,
		label: "your network",
		help: "other devices on your network can open ultrasonics too. with no login, anyone on that network is the owner.",
	},
] as const;

export const networkAccessLabel = (open: boolean) =>
	networkAccessChoices.find((choice) => choice.open === open)?.label;

/** The configuration setting that fixes the choice when it's set (ADR-0045 §6). */
export const NETWORK_ACCESS_SETTING = "HOST";

/** What a save says when the choice differs from what the running app listens on. */
export const SAVED_FOR_NEXT_START =
	"saved. quit ultrasonics and open it again for this to take effect.";

import type { AppletDefinition, Schedule } from "./api-client.ts";

/**
 * An unsaved applet, parked while its builder sends the user to connect a service. It lives in
 * `sessionStorage` because an OAuth flow leaves the page, and comes back to the same tab.
 */
export interface BuilderDraft {
	/** The applet being edited, or undefined for one not yet saved. */
	appletId?: string;
	/** The service being connected: the wizard offers the way back only for this one. */
	service: string;
	name: string;
	enabled: boolean;
	definition: AppletDefinition;
	schedule: Schedule | null;
	pendingWebhook: boolean;
	/** Set when the guided first applet parked it: the step to return to, and its answers beyond the applet. */
	guided?: GuidedPlace;
}

export const GUIDED_STEPS = ["input", "modifier", "output", "when", "name"] as const;
export type GuidedStep = (typeof GUIDED_STEPS)[number];
export type When = "manual" | "schedule" | "webhook";

export interface GuidedPlace {
	step: GuidedStep;
	modifierDecided: boolean;
	when: When | null;
}

const KEY = "ultrasonics.builder-draft";

export function parkDraft(draft: BuilderDraft): void {
	try {
		sessionStorage.setItem(KEY, JSON.stringify(draft));
	} catch {
		// Storage can be unavailable (a private window, a full quota); the draft is then lost, as before.
	}
}

/** The parked draft, if there is one. */
export function parkedDraft(): BuilderDraft | undefined {
	try {
		const stored = sessionStorage.getItem(KEY);
		return stored ? (JSON.parse(stored) as BuilderDraft) : undefined;
	} catch {
		return undefined;
	}
}

/** Takes the parked draft for this applet, so it is restored once and never resurfaces. */
export function takeDraft(appletId: string | undefined): BuilderDraft | undefined {
	const draft = parkedDraft();
	if (!draft || draft.appletId !== appletId) return undefined;
	try {
		sessionStorage.removeItem(KEY);
	} catch {}
	return draft;
}

/** Where the way back from the wizard leads: the builder or guided flow the draft was parked from. */
export const builderRoute = (draft: BuilderDraft) =>
	draft.guided
		? { name: "guided-applet", query: { restore: "1" } }
		: draft.appletId
			? { name: "builder", params: { id: draft.appletId }, query: { restore: "1" } }
			: { name: "new-applet", query: { restore: "1" } };

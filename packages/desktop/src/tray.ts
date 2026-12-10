/** What a tray or menu bar icon asks of the running app. */
export interface TrayActions {
	/** Opens the browser on the running server. */
	open(): void;
	/** The app's one graceful stop (`gracefulStop`): drains runs and exits, once however often called. */
	stop(reason: string): Promise<void>;
}

/** A tray or menu bar icon that is showing. */
export interface Tray {
	/** Takes the icon down, as the app exits. */
	remove(): void;
}

/** Shows the OS's icon for the app once the server listens (ADR-0045 §7). */
export type StartTray = (actions: TrayActions) => Tray;

/** What the icon's menu, and the OS's own quit and sign-out paths, ask the app to do. */
export interface TrayHandlers {
	/** Opens the browser on the running server. */
	onOpen(): void;
	/** Stops the app through `gracefulStop`, which drains runs; `reason` is logged. */
	onExit(reason: string): void;
}

/** The app's icon in the Windows notification area or the macOS menu bar (ADR-0045 §7). */
export interface Tray {
	start(handlers: TrayHandlers): void;
	/** Removes the icon. Never rejects, so the app always gets to exit. */
	stop(): Promise<void>;
}

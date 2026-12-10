/**
 * Shows an error that stops the app starting. The Windows and macOS builds replace it with a native
 * message box, since neither has a console to read.
 */
export type ShowFatal = (title: string, message: string) => void;

/** The title a fatal start error is shown under. */
export const FATAL_TITLE = "ultrasonics can't start";

/** The default `ShowFatal`: the message on the terminal, which is enough on Linux. */
export const printFatal: ShowFatal = (_title, message) => console.error(message);

/** What `showFatal` is given: what went wrong, as `main.ts` prints it, then where the log is. */
export function fatalMessage(problem: string, logPath: string): string {
	return `${problem.trimEnd()}\n\nThe log is at ${logPath}.`;
}

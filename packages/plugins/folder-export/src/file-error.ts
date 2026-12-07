/** A failed write, naming the file it failed on. */
export class FileError extends Error {
	constructor(
		readonly file: string,
		readonly code: string,
	) {
		super(`${file} (${code})`);
	}
}

/** The error's code, such as `ENOSPC`, or its message when it has none. */
export function codeOf(error: unknown): string {
	const code = (error as NodeJS.ErrnoException).code;
	return code ?? (error instanceof Error ? error.message : String(error));
}

/** Runs `op`, turning its failure into a `FileError` on `file`. */
export async function writingTo<T>(file: string, op: () => Promise<T>): Promise<T> {
	try {
		return await op();
	} catch (error) {
		throw new FileError(file, codeOf(error));
	}
}

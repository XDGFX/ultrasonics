import type { ConfigurationProblem } from "./configuration.ts";

/** What an entry prints when boot refuses: every problem, each setting with its message under it. */
export function refusalMessage(problems: readonly ConfigurationProblem[]): string {
	return [
		"ultrasonics cannot start until these are fixed:\n",
		...problems.map((problem) => `${problem.setting}\n  ${problem.message}\n`),
	].join("\n");
}

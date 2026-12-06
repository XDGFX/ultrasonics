/** What a build nobody stamped reports: a checkout, or an image built without `VERSION`. Not a release. */
export const DEV_VERSION = "0.0.0-dev";

/** `MAJOR.MINOR.PATCH`, with an optional pre-release suffix such as `-beta.1`. */
const STAMP = /^\d+\.\d+\.\d+(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/;

/**
 * The version the image's `VERSION` build argument stamped into `ULTRASONICS_VERSION`, or
 * {@link DEV_VERSION} when the stamp is missing or malformed.
 */
export function runningVersion(env: Record<string, string | undefined>): string {
	const stamped = env.ULTRASONICS_VERSION;
	return stamped !== undefined && STAMP.test(stamped) ? stamped : DEV_VERSION;
}

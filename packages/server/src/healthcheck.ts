// The image's `HEALTHCHECK`: exits 0 when the server answers on its own port. Boot listens last
// (ADR-0015 §3), so any answer below 500 means it booted, proxy mode's 401 with no session included.
import { DEFAULT_PORT } from "./default-port.ts";

const port = process.env.PORT ?? DEFAULT_PORT;

// A proxy the container's environment names is for plugins to reach their services through, and
// `fetch` would ask it for this loopback address too.
process.env.NO_PROXY = "127.0.0.1";
process.env.no_proxy = "127.0.0.1";

try {
	const response = await fetch(`http://127.0.0.1:${port}/api/instance`);
	if (response.status >= 500) {
		console.error(`ultrasonics answered ${response.status}`);
		process.exit(1);
	}
} catch (error) {
	console.error(`ultrasonics did not answer on port ${port}:`, error);
	process.exit(1);
}

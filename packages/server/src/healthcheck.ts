// The image's `HEALTHCHECK`: exits 0 when the server answers on its own port. Boot listens last
// (ADR-0015 §3), so any answer below 500 means it booted, proxy mode's 401 with no session included.
const port = process.env.PORT ?? "5000";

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

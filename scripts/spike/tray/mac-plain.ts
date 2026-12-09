// Spike: a plain (non-Cocoa) Bun executable as an app bundle's CFBundleExecutable. Logs every
// signal it gets, to show what a Dock Quit or a quit Apple event does to it.
const log = (msg: string) => console.log(`[mac-plain ${Date.now() % 100000}] ${msg}`);
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("ok") });
log(`started pid ${process.pid}, server on ${server.port}`);
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT", "SIGUSR1"] as const) {
	process.on(sig, () => {
		log(`SIGNAL ${sig}`);
		server.stop();
		process.exit(0);
	});
}
setInterval(() => log("alive"), 2000);

// Spike only: which fetch to a loopback Bun.serve comes back empty on Windows?
//   bun scripts/spike/windows-fetch-diag.ts
const server = Bun.serve({
	port: 0,
	hostname: "127.0.0.1",
	fetch: () => Response.json({ ok: true }),
});
const url = `http://127.0.0.1:${server.port}/rest/ping.view?f=json`;

async function describe(label: string, init?: RequestInit & Record<string, unknown>) {
	try {
		const response = await fetch(url, init);
		const text = await response.text();
		console.log(
			`${label}: ${response.status} headers=${JSON.stringify([...response.headers])} body=${JSON.stringify(text)}`,
		);
	} catch (error) {
		console.log(`${label}: threw ${error}`);
	}
}

await describe("plain");
await describe("Accept + User-Agent", {
	headers: { Accept: "application/json", "User-Agent": "ultrasonics/0" },
});
await describe("redirect manual", { redirect: "manual" });
await describe("AbortSignal.timeout", { signal: AbortSignal.timeout(10_000) });
await describe("tls option on http", { tls: { rejectUnauthorized: true } });
await describe("all of Subsonic's options", {
	method: "GET",
	headers: { Accept: "application/json", "User-Agent": "ultrasonics/0" },
	redirect: "manual",
	signal: AbortSignal.timeout(10_000),
	tls: { rejectUnauthorized: true },
});

const workerSource = `self.onmessage = async (event) => {
	try {
		const response = await fetch(event.data);
		postMessage(response.status + " " + JSON.stringify([...response.headers]) + " " + JSON.stringify(await response.text()));
	} catch (error) { postMessage("threw " + error); }
};`;
const workerUrl = URL.createObjectURL(new Blob([workerSource], { type: "application/javascript" }));
const worker = new Worker(workerUrl);
const fromWorker = await new Promise((resolve) => {
	worker.onmessage = (event) => resolve(event.data);
	worker.postMessage(url);
});
console.log(`from a Worker: ${fromWorker}`);
worker.terminate();

const child = Bun.spawn(
	[
		process.execPath,
		"-e",
		`const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => Response.json({ ok: true }) }); console.log(s.port);`,
	],
	{ stdout: "pipe" },
);
const reader = child.stdout.getReader();
const { value } = await reader.read();
const childPort = new TextDecoder().decode(value).trim();
const other = await fetch(`http://127.0.0.1:${childPort}/`, { signal: AbortSignal.timeout(10_000) });
console.log(
	`another process's server: ${other.status} headers=${JSON.stringify([...other.headers])} body=${JSON.stringify(await other.text())}`,
);
child.kill();
server.stop(true);
process.exit(0);

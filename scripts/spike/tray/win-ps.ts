// Spike: a notification-area icon run by a hidden Windows PowerShell 5.1 child, over
// stdin/stdout. The child prints `ready`, `open` or `exit`; the parent sends `click <n>` (to
// simulate a menu click) or `quit`. EOF on the child's stdin (the parent died) ends the child.
import { appendFileSync } from "node:fs";

const LOG = process.env.TRAY_LOG;
const log = (msg: string) => {
	const line = `[win-ps ${Date.now() % 100000}] ${msg}`;
	console.log(line);
	if (LOG) appendFileSync(LOG, `${line}\n`);
};

// Single quotes only: the script travels as one command-line argument.
const PS = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$global:icon = New-Object System.Windows.Forms.NotifyIcon
$global:icon.Icon = [System.Drawing.SystemIcons]::Application
$global:icon.Text = 'ultrasonics'
$global:menu = New-Object System.Windows.Forms.ContextMenuStrip
$open = $global:menu.Items.Add('Open ultrasonics')
$open.add_Click({ [Console]::Out.WriteLine('open'); [Console]::Out.Flush() })
$exit = $global:menu.Items.Add('Exit ultrasonics')
$exit.add_Click({ [Console]::Out.WriteLine('exit'); [Console]::Out.Flush() })
$global:icon.ContextMenuStrip = $global:menu
$global:icon.add_DoubleClick({ [Console]::Out.WriteLine('open'); [Console]::Out.Flush() })
$global:icon.Visible = $true
# Console.In.ReadLineAsync is synchronous on .NET Framework, so read the raw stream instead.
$global:reader = New-Object System.IO.StreamReader([Console]::OpenStandardInput())
$global:pending = $global:reader.ReadLineAsync()
$global:timer = New-Object System.Windows.Forms.Timer
$global:timer.Interval = 100
$global:timer.add_Tick({
  while ($global:pending.IsCompleted) {
    $line = $global:pending.Result
    if ($line -eq $null -or $line -eq 'quit') {
      $global:timer.Stop(); $global:icon.Visible = $false; $global:icon.Dispose()
      [System.Windows.Forms.Application]::Exit(); return
    }
    if ($line -match '^click (\\d)$') { $global:menu.Items[[int]$matches[1]].PerformClick() }
    $global:pending = $global:reader.ReadLineAsync()
  }
})
$global:timer.Start()
[Console]::Out.WriteLine('ready'); [Console]::Out.Flush()
[System.Windows.Forms.Application]::Run()
`;

const t0 = performance.now();
const child = Bun.spawn(
	["powershell.exe", "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", PS],
	{ stdin: "pipe", stdout: "pipe", stderr: "pipe", windowsHide: true },
);
log(`helper pid ${child.pid}`);
(async () => {
	const err = await new Response(child.stderr).text();
	if (err.trim()) log(`helper stderr: ${err.trim()}`);
})();
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("ok") });

let stopping = false;
async function shutdown(reason: string) {
	if (stopping) return;
	stopping = true;
	log(`SHUTDOWN begin (${reason})`);
	await Bun.sleep(200); // stands in for draining runs
	server.stop();
	child.stdin.write("quit\n");
	child.stdin.flush();
	const code = await child.exited;
	log(`SHUTDOWN done (helper exited ${code})`);
	process.exit(0);
}

let ready = false;
(async () => {
	const decoder = new TextDecoder();
	for await (const chunk of child.stdout) {
		for (const line of decoder.decode(chunk).split(/\r?\n/).filter(Boolean)) {
			log(`helper says ${line}`);
			if (line === "ready" && !ready) {
				ready = true;
				log(`helper ready in ${(performance.now() - t0).toFixed(0)} ms`);
				if (process.argv.includes("--self-test")) void selfTest();
			}
			if (line === "exit") void shutdown("menu");
		}
	}
	log(`helper stdout closed (exit code ${await child.exited})`);
})();
process.on("SIGINT", () => void shutdown("SIGINT"));

async function selfTest() {
	log(`fetch: ${(await fetch(`http://127.0.0.1:${server.port}/`)).status}`);
	child.stdin.write("click 0\n");
	child.stdin.flush();
	await Bun.sleep(800);
	child.stdin.write("click 1\n");
	child.stdin.flush();
}
if (process.argv.includes("--self-test")) {
	setTimeout(() => {
		log("SELF-TEST TIMED OUT");
		child.kill();
		process.exit(2);
	}, 30000);
}

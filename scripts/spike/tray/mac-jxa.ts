// Spike: a menu bar icon run by a hidden `osascript -l JavaScript` child, over stdin/stdout.
// The child prints `ready`, `open` or `exit`; the parent sends `click <n>` (to simulate a menu
// click) or `quit`. EOF on the child's stdin (the parent died) also ends the child.
const log = (msg: string) => console.log(`[mac-jxa ${Date.now() % 100000}] ${msg}`);

const JXA = String.raw`
ObjC.import('Cocoa');
const app = $.NSApplication.sharedApplication;
app.setActivationPolicy(1); // accessory: no Dock icon
const stdout = $.NSFileHandle.fileHandleWithStandardOutput;
const stdin = $.NSFileHandle.fileHandleWithStandardInput;
function emit(s) { stdout.writeData($(s + "\n").dataUsingEncoding($.NSUTF8StringEncoding)); }
let menu, item;
ObjC.registerSubclass({
  name: 'TrayTarget',
  methods: {
    'openUltrasonics:': { types: ['void', ['id']], implementation: function (s) { emit('open'); } },
    'exitUltrasonics:': { types: ['void', ['id']], implementation: function (s) { emit('exit'); } },
    'onStdin:': { types: ['void', ['id']], implementation: function (note) {
      const data = note.userInfo.objectForKey($.NSFileHandleNotificationDataItem);
      // The bridge wraps NSUInteger, so compare by value. Zero bytes is EOF: the parent is gone.
      if (Number(data.length) === 0) { $.NSStatusBar.systemStatusBar.removeStatusItem(item); app.terminate(null); return; }
      const text = $.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding).js;
      for (const line of text.split("\n")) {
        const m = line.match(/^click (\d)$/);
        if (m) menu.performActionForItemAtIndex(Number(m[1]));
        if (line === 'quit') { $.NSStatusBar.systemStatusBar.removeStatusItem(item); app.terminate(null); }
      }
      stdin.readInBackgroundAndNotify;
    } },
  },
});
const target = $.TrayTarget.alloc.init;
item = $.NSStatusBar.systemStatusBar.statusItemWithLength(-1);
item.button.title = $('♫');
menu = $.NSMenu.alloc.init;
[['Open ultrasonics', 'openUltrasonics:'], ['Exit ultrasonics', 'exitUltrasonics:']].forEach(([t, a]) => {
  const mi = $.NSMenuItem.alloc.initWithTitleActionKeyEquivalent($(t), a, $(''));
  mi.target = target;
  menu.addItem(mi);
});
item.menu = menu;
$.NSNotificationCenter.defaultCenter.addObserverSelectorNameObject(
  target, 'onStdin:', $.NSFileHandleReadCompletionNotification, stdin);
stdin.readInBackgroundAndNotify;
emit('ready');
app.run;
`;

const t0 = performance.now();
const child = Bun.spawn(["/usr/bin/osascript", "-l", "JavaScript", "-e", JXA], {
	stdin: "pipe",
	stdout: "pipe",
	stderr: "inherit",
});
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

(async () => {
	const decoder = new TextDecoder();
	for await (const chunk of child.stdout) {
		for (const line of decoder.decode(chunk).split("\n").filter(Boolean)) {
			log(`helper says ${line}`);
			if (line === "ready") log(`helper ready in ${(performance.now() - t0).toFixed(0)} ms`);
			if (line === "exit") void shutdown("menu");
		}
	}
})();
process.on("SIGINT", () => void shutdown("SIGINT"));

if (process.argv.includes("--self-test")) {
	setTimeout(async () => {
		log(`fetch: ${(await fetch(`http://127.0.0.1:${server.port}/`)).status}`);
		child.stdin.write("click 0\n");
		child.stdin.flush();
		await Bun.sleep(500);
		child.stdin.write("click 1\n");
		child.stdin.flush();
	}, 3000);
}

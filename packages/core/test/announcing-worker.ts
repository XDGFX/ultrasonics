// A worker entry other than the default: it logs its own URL, then is the real plugin worker.
import "../src/plugin-worker.ts";

postMessage({ kind: "log", entry: { level: "info", message: import.meta.url } });

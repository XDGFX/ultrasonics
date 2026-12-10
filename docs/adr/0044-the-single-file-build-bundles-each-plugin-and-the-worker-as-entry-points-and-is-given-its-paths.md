# ADR-0044 — The single-file build bundles each plugin and the worker as entry points, and is given its paths

**Status:** Accepted (Cal, 2026-12-10)
**Date:** 2026-12-10
**Amends:** ADR-0031's "the executor is given the plugin's resolved module path" (where the path comes from) and its consequence on a compiled `packages/cli`
**Research:** `docs/research/bare-metal-and-single-file-builds.md` §5
**Spec:** [Spec: the desktop app](https://github.com/XDGFX/ultrasonics/issues/369)

## Context

`bun build --compile packages/server/src/main.ts` builds, and the binary exits at once. Three things assume a source tree on disk:

- the registry resolves each plugin with `import.meta.resolve`, and there's no `node_modules` inside the binary;
- `WorkerExecutor` finds its worker beside its own source, but inside the binary every module's `import.meta.url` is the binary's own path, and a worker is reachable only as a separate entry point under its built `.js` name;
- `openDatabase` reads `../migrations`, and the app serves `../../web/dist`, both relative to their source.

The spike made a working file on all three OSes with a generated entry point and two environment-variable hooks. The hooks were the spike's shortcut, not a design.

## Decision

1. **The registry has two forms from one list.** The source form, which `main.ts` and the tests use, is unchanged. The compiled form is generated at build time from `officialPlugins`' keys: one entry point per plugin, and a registry whose entries' `path` names that entry point's bundled `.js` file and whose `load()` is a static import of it. It is never committed, and a test fails if the two forms list different plugins.
2. **The executor is given its worker entry.** `WorkerExecutor` takes the worker's module URL as an option, defaulting to the worker beside its source. The executor is still handed each plugin's module path and nothing else (ADR-0031). Only where the paths come from changes.
3. **Boot is given its migrations folder and web root.** `openDatabase`'s `migrationsFolder` option becomes a real one that boot passes through. `webRoot` already is.
4. **The UI and migrations are embedded, then unpacked on start** into a folder named by a hash of their contents, inside the app's data folder. They are unpacked once per build, and other builds' folders are removed.
5. **The build stages everything under one folder and compiles from inside it with relative paths**, the plugin entry points and the worker as extra entry points, because Bun roots its embedded file system at the entry points' common folder.
6. **The version is stamped at build time**, so the update check sees the release.

The plugin SDK, `PluginRegistry` and ADR-0031's worker rules are unchanged.

## Considered options

- **The spike's environment-variable hooks.** Rejected: a setting a user could set by accident, standing in for what the entry point knows at build time.
- **Serving the UI straight from the embedded files.** Rejected for now: it saves the unpack, but needs a static handler of our own in place of Hono's, and the migrations need a real folder for drizzle's migrator anyway.
- **Unpacking to the OS's temporary folder,** as the spike did. Rejected: an OS may clean it under a running app.
- **Committing the compiled registry.** Rejected: a second hand-kept list drifts from the first, and the test against drift would be the same work as generating it.

## Consequences

- A plugin added to `officialPlugins` is in the next compiled build with nothing else to do.
- ADR-0031's consequence that "a compiled `packages/cli` would have to bundle the worker entry and every plugin as extra entry points" is now how every compiled build works.
- The first start of a new build writes about 1 MB of UI and migrations into the data folder.
- The two Bun rules (one root, `.js` names) are Bun's behaviour today, not a promise. The desktop smoke tests gate each Bun upgrade, so a change is caught before the pin moves.

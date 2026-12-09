# Research: running without Docker, and as a single file

**Date:** 2026-12-09
**Informs:** whether install targets other than Docker are worth productising. ADR-0015 left them
out of scope as "packaging work, not a contract"; this note does not recommend a scope.
**Versions:** Bun **1.4.2** (the repo's pin) on GitHub's `windows-latest` (Windows Server, x64),
`macos-latest` (arm64) and `ubuntu-24.04` (x64) runners, plus local macOS arm64
**Evidence:** the branch `spike/bare-metal`, archived as the tag `archive/spike-bare-metal`. Its
workflow is `.github/workflows/spike-bare-metal.yml`; the smoke test is
`scripts/spike/bare-metal-smoke.ts`; the single-file build is `scripts/spike/compile.ts`.

CI runs, all on `spike/bare-metal`:

- Run 1, the first full pass: <https://github.com/XDGFX/ultrasonics/actions/runs/48263222595>
- Run 2, CRLF against LF checkouts, and what the Subsonic client received:
  <https://github.com/XDGFX/ultrasonics/actions/runs/48266057180>
- Run 3, a loopback `fetch` probe: <https://github.com/XDGFX/ultrasonics/actions/runs/48267143102>
- Run 4, each package's tests in their own process:
  <https://github.com/XDGFX/ultrasonics/actions/runs/48269052494>

## 1. Question

Docker is the only documented install. Can ultrasonics 2.0 run without it, on Windows, macOS and
Linux, and ideally as one downloadable file a non-technical person double-clicks? There is no
Windows machine to hand, so every Windows result below comes from a GitHub Actions runner.

## 2. Verdicts

| Question | Verdict |
| --- | --- |
| The test suite on Windows | Runs, but fails 1,019 of 2,484 tests. Almost all of that is two causes; see §3. |
| From source, no Docker | **Works on all three OSes with no product change.** |
| A single file | **Works on all three OSes**, with a generated entry point and two small hooks into product code (§5). Cross-compiling every target from one Linux runner also works. |
| What a non-technical user hits | Unsigned-binary warnings on Windows and macOS, a server that refuses to start without two settings, no browser opening, a console window as the only control, and a port open to the network. None of it is solved today (§6). |

## 3. The test suite on Windows

`bun install --frozen-lockfile` succeeds. `bun run test` exits 1: the non-UI suite has 1,462 pass,
1,019 fail and 3 skip of 2,484 tests in 386 s (the whole Linux CI gate, lint and type-check
included, takes under two minutes), and the UI suite has
171 pass and 12 fail. With `core.autocrlf` off, 1,017 and 11 fail; line endings account for 3
tests in total.

### 3.1 The two causes behind most failures

1. **A SQLite file stays locked after `close()` (352 failures directly).** Every test helper that
   removes its temporary data directory after a test fails with `EBUSY: resource busy or locked`.
   The server's own `stop()` calls `db.close()`, and the contract server in `packages/web` still
   cannot remove the directory straight after it. POSIX lets you unlink an open file; Windows does
   not. The likely reason is that `bun:sqlite`'s default `close()` defers the real close while
   prepared statements are still alive, and `db.query()` and drizzle keep statements cached.
   - In product code this matters wherever a database file is deleted or moved after its close.
     The server does not do that today; `local-music-database` does when its index is damaged
     (below), and a future "restore a backup" or "move the data directory" feature would.
   - **Likely fix:** finalise cached statements before closing, or close with `close(true)` and
     find what still holds a statement. Small (S), plus test helpers that close before they clean
     up.
2. **A leaked `fetch` stub (most of the remaining ~650).**
   `packages/server/src/service-routes.test.ts` replaces `globalThis.fetch` with one that answers `new Response()`, and an `afterEach` puts the
   real one back. On Windows an earlier `afterEach` in the same file throws the `EBUSY` above, the
   restore never runs, and every test file after it in the same `bun test` process gets an empty
   `200` with no headers from every fake service. The Subsonic client logged exactly that for 265
   requests (run 2: `200 [] ""`). Run 3's probe confirms that a loopback `fetch` to `Bun.serve` on
   Windows works normally: in-process, from a `Worker` and from another process. This is a test
   isolation bug that Windows exposes; it is not a Windows bug in the plugins.
   - **Likely fix:** restore the stub in a `try`/`finally` or with `spyOn(...).mockRestore()` in a
     hook that cannot be skipped. Trivial (XS) once cause 1 is fixed.

Run 4 runs each package's tests in a separate process, so the leak cannot spread between packages:

- **Every service plugin passes on Windows:** apple-music, custom-file, deezer, folder-export,
  local-playlists, log-tracks, playlist-merger, plex, spotify, tidal, webhook-output and youtube
  all have 0 failures. So do `matcher` (273 tests), `plugin-sdk` (337), `registry` and
  `docs-site`.
- **Nearly all of what still fails is cause 1:** `server` 237 of 336, `v1-import` 58 of 136,
  `db` 57 of 72 and `local-music-database` 35 of 37, all `EBUSY` on cleanup.
- **The rest is a handful:** `core` 1, `itunes-library` 1, `lastfm` 1, `subsonic` 8 (all in its
  `scripts/`), `scripts` 11 and `lint` 1 (§3.2).
- **Cause 1 is also a product bug in one plugin.** When `local-music-database` finds its
  `library.db` damaged, it closes the database and deletes the file to rebuild it
  (`library-index.ts`). On Windows that delete is likely to fail with the same `EBUSY`, so the
  recovery would not work there. This was not seen directly; it follows from the tests.

### 3.2 Everything else

Each is one or two tests. "Real" means product behaviour differs on Windows.

| Failure | Category | Likely fix and size |
| --- | --- | --- |
| `main.test.ts`: the server exits 143, not 0, on `SIGTERM` | **Real.** Windows has no `SIGTERM`; `kill()` is `TerminateProcess`, so runs are not drained and the next boot marks them `interrupted` (ADR-0018 §4). Ctrl+C in a console does arrive as `SIGINT` and is handled. | Skip the test on Windows; give a Windows install a graceful stop of its own (Ctrl+C, a tray "Quit", or a service manager's stop). S for the test, more with a launcher (§6). |
| `scripts/native-code.test.ts`: evidence paths come back as `build\Release\b.node` | **Real, in tooling.** `scripts/native-check.ts` reports OS-native separators. | Normalise to `/`. XS. |
| `lint/no-worker-unsafe-code.test.ts`: `bunx biome lint` times out at 5 s and returns no JSON | Tooling: the first `bunx` on a cold Windows runner is slow. | A longer timeout, or call the installed Biome binary. XS. |
| `packages/core/src/worker-soak.test.ts`: `Module not found "/D:/a/…/never-answering-servers.ts"` | Test assumes POSIX: it passes `new URL(…).pathname` as a file path. | `fileURLToPath`. XS. |
| `itunes-library` "a file it may not open": `chmod 0o000` does not stop Windows reading it | Test assumes POSIX permissions. | Skip on Windows. XS. |
| `packages/web/scripts/logo-files.test.ts`: committed SVGs differ | Tooling: CRLF checkout. Passes with `core.autocrlf` off. | A `.gitattributes` with `* text=auto eol=lf`. XS. |
| `subsonic/scripts/navidrome-library.test.ts` (8): library paths come back with `\` | **Real, in a development script.** `libraryPath` builds a relative path with `path.join`. | `path.posix.join` for the relative part. XS. |
| `lint/workflows.test.ts` | The spike's own workflow uses unpinned `upload-artifact@v4`; not a Windows failure. | None needed on the trunk. |

The Windows-sensitive product code that the brief asked about passes: `folder-export` (which
renames over existing files and calls `statfs`) and `custom-file` (which writes to a temporary
file and renames it into place) have no Windows failures, and neither has the `local-playlists`
`file://` and Windows-path handling.

### 3.3 Size

Getting `windows-latest` green and keeping it in CI: about **M**, two to four days. Most of that is
finding what holds the SQLite statements open; the rest is small test fixes and a CI job.

## 4. From source, without Docker

On each runner: `bun install --frozen-lockfile`, `bun run --cwd packages/web build`, then
`bun packages/server/src/main.ts` with `ENCRYPTION_KEY=auto`, `AUTH_SOURCE=bootstrapped`,
`DATA_DIR` set to a fresh temporary directory and `UPDATE_CHECK=off`. The smoke test checks that
`/api/instance` answers, that `/`, a hashed script asset and an SPA route (`/applets`) are served,
and that a `local-playlists` → `log-tracks` applet on
`packages/plugins/local-playlists/test/fixtures/playlists` runs and succeeds through the API. It
then stops the server and starts it again on the same data directory.

| OS | First start | Restart | Applet run | Stop |
| --- | --- | --- | --- | --- |
| Windows x64 | 1,038 ms | 221 ms | 185 ms, succeeded | Forced (no `SIGTERM`) |
| macOS arm64 | 565 ms | 226 ms | 168 ms, succeeded | Clean, exit 0 |
| Linux x64 | 262 ms | 187 ms | 157 ms, succeeded | Clean, exit 0 |

The first start includes creating the database, running migrations and writing the `auto` key
file. The applet runs in a plugin `Worker` (ADR-0031) on every OS, Windows included, and a Windows
`DATA_DIR` path works.

**Productising this route: S**, one to two days. A docs page per OS (install Bun, clone, build the
UI, set the two required settings, run), plus an example of keeping it running: a systemd unit, a
launchd plist, and a Windows Task Scheduler entry or NSSM service. It needs no product change. Its
audience is people comfortable with a terminal and git, which is close to the audience Docker
already serves.

## 5. A single file

### 5.1 What stops `main.ts` compiling as it is

`bun build --compile packages/server/src/main.ts` builds, and the binary exits at once with
`Cannot find module '@ultrasonics/plugin-apple-music' from '/$bunfs/root/ultrasonics'`. Three
things assume a source tree on disk:

1. **The registry resolves plugin paths at runtime.** `packages/registry/src/index.ts` calls
   `import.meta.resolve("@ultrasonics/plugin-…")` when the module loads, and inside the binary
   there is no `node_modules` to resolve from.
2. **The executor finds its worker beside its own source.** `worker-executor.ts` starts
   `new URL("./plugin-worker.ts", import.meta.url)`. Inside the binary every bundled module's
   `import.meta.url` is the binary's own bunfs path (`/$bunfs/root/ultrasonics`), and a worker
   entry is reachable only as a separate entry point, by its built `.js` name. Asking for the `.ts`
   name fails with `ModuleNotFound … (entry point)`. Research §8 for ADR-0031 predicted this.
3. **Migrations and the UI are read from disk.** `packages/db/src/open.ts` reads
   `../migrations` relative to its source, and `app.ts` serves `../../web/dist`.

### 5.2 What the spike did

`scripts/spike/compile.ts` writes a staging directory and compiles from inside it:

- **One entry point per plugin** (`plugins/<name>.ts`, each re-exporting the plugin's
  `src/index.ts`), **the worker entry** (`plugin-worker.ts`) and **a generated `main.ts`**. Each
  registry entry's `path` is `new URL("./plugins/<name>.js", import.meta.url).href`, and its
  `load()` is a static `import()` of the same file.
- **The UI's `dist` and the migrations are embedded** with `import … with { type: "file" }`. On
  start they are copied to `<tmpdir>/ultrasonics-runtime-<hash of their contents>/` if that is not
  already there, and boot gets that `web` folder as `webRoot`.
- **Two spike-only hooks in product code**, each read from an environment variable the generated
  entry sets: `ULTRASONICS_MIGRATIONS_DIR` in `openDatabase`, and `ULTRASONICS_PLUGIN_WORKER` in
  `WorkerExecutor` (the worker's bunfs `.js` URL).

Two Bun details cost time and would bite a real build:

- **Every entry point and every embedded file must sit under one directory, and the build must be
  given relative paths from it.** The bunfs root is the common ancestor of the entry points. Given
  absolute paths, or an embedded file outside the staging directory, the root moves and the worker
  is no longer at `/$bunfs/root/plugin-worker.js`.
- **A worker or plugin entry has to be named with `.js`**, and a `file://` URL or a plain bunfs
  path both work.

### 5.3 Results

Each binary was copied to an empty directory away from the checkout and given the same smoke test
as §4. Native builds were made on their own OS; cross-builds were all made on one `ubuntu-24.04`
runner and then run on their own OS.

| Target | Size | Minified | First start | Restart | Applet run |
| --- | --- | --- | --- | --- | --- |
| `bun-windows-x64`, native | 110.6 MB | 103.5 MB | 632 ms | 141 ms | succeeded |
| `bun-windows-x64`, cross-built | 110.6 MB | | 881 ms | 199 ms | succeeded |
| `bun-darwin-arm64`, native | 86.9 MB | 79.8 MB | 319 ms | 180 ms | succeeded |
| `bun-darwin-arm64`, cross-built | 86.9 MB | | 244 ms | 115 ms | succeeded |
| `bun-linux-x64`, native | 105.8 MB | 98.8 MB | 187 ms | 184 ms | succeeded |
| `bun-linux-x64`, cross-built | 105.8 MB | | 133 ms | 133 ms | succeeded |
| `bun-linux-arm64`, cross-built | 105.8 MB | | not run | | |
| `bun-darwin-x64`, cross-built | 93.9 MB | | not run | | |

Most of each binary is the Bun runtime itself; the app (16 plugins, the server and about 1 MB of
UI) adds roughly 10 MB. Times are from one CI run each, so treat them as orders of magnitude. The
first start also unpacks the UI and migrations. `bun:sqlite` needed nothing.

### 5.4 The change to how workers are loaded

The executor's contract stays as ADR-0031 has it: it is handed a module path for the worker to
`import()`. What changes is where the paths come from:

- The registry needs **a compiled form** in which each entry's `path` names a bundled entry point
  (`/$bunfs/root/plugins/<name>.js`) and `load()` is a static import. That form can be generated at
  build time from the same plugin list. The source form stays as it is.
- `WorkerExecutor` needs **its worker entry passed in** (a constructor option) rather than computed
  from its own `import.meta.url`, so a compiled build can name `/$bunfs/root/plugin-worker.js`.
- Migrations and the built UI need **an injectable location**: an `openDatabase` option that boot
  passes through, and the existing `webRoot` boot option. The alternative is serving the UI
  straight from the embedded files, which saves the unpacking step but needs a static handler that
  reads `Bun.embeddedFiles` instead of Hono's `serveStatic`.

None of this touches the plugin SDK. It does amend what ADR-0031 says about how the executor gets
the plugin path, so it would want a short ADR.

### 5.5 Size

**Single-file builds with a release workflow: L**, roughly one to two weeks, before signing.

- The registry's compiled form, the injected worker entry and asset locations, and a supported
  build script: M.
- A release workflow that cross-compiles every target on one Linux runner, smoke tests each on its
  own OS (as this spike does), and attaches them to the GitHub release: S to M.
- Everything in §6 that makes it a double-click install and not a terminal one: M, plus signing.

## 6. What a non-technical user would still hit

### 6.1 Unsigned-binary warnings

- **Windows.** An unsigned download shows SmartScreen's "Windows protected your PC", and the user
  has to choose to run it anyway. Signing does not remove the warning straight away. An OV or EV
  certificate shows the publisher's name, but the file stays "unrecognized until reputation
  accumulates", which "can take several weeks and hundreds of clean installs". EV no longer skips
  that: "Paying a premium for EV solely to avoid SmartScreen warnings is no longer justified." On
  Windows 11, Smart App Control can block an unsigned file outright.
  ([Microsoft: SmartScreen reputation](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation))
  - **Microsoft's Artifact Signing** (formerly Trusted Signing) starts at USD 9.99 a month and
    keeps keys in Microsoft's HSMs. It is open to organisations in Australia, but "individual
    developers must be located in the United States or Canada", so an individual in Australia
    cannot use it.
    ([overview](https://learn.microsoft.com/en-us/azure/artifact-signing/overview),
    [quickstart](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart))
  - **A commercial OV certificate** has to keep its private key on hardware or a cloud HSM, under
    the CA/Browser Forum's code-signing rules since June 2023
    ([CA/B Forum](https://cabforum.org/working-groups/code-signing/requirements/)). One indicative
    price is USD 129 a year from SSL.com, plus a USD 379 token or a cloud-signing subscription
    ([SSL.com](https://www.ssl.com/certificates/code-signing/buy/)).
- **macOS.** Since macOS 15, a user can no longer Control-click past Gatekeeper. For an unsigned or
  un-notarised download they have to go to System Settings › Privacy & Security › Open Anyway
  ([Apple developer news](https://developer.apple.com/news/?id=saqachfa),
  [Apple support](https://support.apple.com/en-us/102445)). Removing that takes the Apple Developer
  Program (USD 99 a year, charged in local currency;
  [Apple](https://developer.apple.com/support/purchase-activation/)), a Developer ID Application
  certificate, the hardened runtime and notarisation. A bare executable can be notarised, but its
  ticket cannot be stapled to it, so Gatekeeper checks online on first run
  ([Apple: customising notarisation](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow)).
  A zip or a `.dmg` can carry a stapled ticket. Bun documents `codesign` with JIT entitlements for
  compiled executables ([Bun](https://bun.com/docs/guides/runtime/codesign-macos-executable)).
  Bun 1.4.2's darwin output is ad-hoc signed by the linker, which Gatekeeper treats as unsigned.
  A download through `curl` is not quarantined, so a terminal install avoids the prompt
  ([Apple forums, Apple DTS](https://developer.apple.com/forums/thread/666452)).
- **Linux.** There is no signing gate; a downloaded binary needs `chmod +x`.

### 6.2 With no environment variables

Double-clicked, the binary gets none of the settings the smoke test sets:

- **`ENCRYPTION_KEY` and `AUTH_SOURCE` are required** (ADR-0015 §1), so the server prints why it
  refuses and exits. On Windows, Explorer opens a console window for the `.exe`, and the window
  closes as soon as the process exits, so the explanation is never seen. On macOS, Finder opens the
  binary in Terminal, which keeps the message on screen. A desktop build would need either a
  first-run choice (a page in the UI, or a prompt) or a desktop default of `ENCRYPTION_KEY=auto`
  and `AUTH_SOURCE=bootstrapped`. The second contradicts ADR-0015 §1 as written and would need an
  ADR that explains why the desktop case is different.
- **`DATA_DIR` falls back to `./data`, relative to the working directory**, which is the
  executable's folder when double-clicked on Windows and the home folder when opened through
  Terminal on macOS. A desktop build would pass boot's existing `defaultDataDir` option an OS
  convention: `%LOCALAPPDATA%\ultrasonics`, `~/Library/Application Support/ultrasonics`, or
  `$XDG_DATA_HOME/ultrasonics`.
- **The `auto` key file's `0o600` mode means little on Windows**, where Node and Bun map file modes
  only onto the read-only flag. Under the user's own profile folder, the profile's access control
  protects it instead.
- **The server listens on every interface.** `Bun.serve` is given no `hostname`. On Windows the
  first listen on a public network is likely to bring up a Windows Defender Firewall prompt (not
  tested; a runner has no desktop session). With `bootstrapped`, it also hands the owner's account
  to anyone on the same network: a laptop on café Wi-Fi is the obvious case. A desktop build would
  want `127.0.0.1` by default, which is an `AUTH_SOURCE`-adjacent security decision.

### 6.3 Opening it, and stopping it

- **Nothing opens a browser.** The user would have to know to visit `http://localhost:5000`. A
  desktop build would open it once the server listens (`start`, `open` or `xdg-open`).
- **The only way to stop it is the console window.** Ctrl+C stops it cleanly on every OS. Closing
  the window on Windows ends the process without the graceful shutdown (§3.2). A run in progress
  is then marked `interrupted` on the next start. Starting at login means a Windows Startup-folder
  shortcut, a launchd agent or a systemd user unit.
- **A console window that has to stay open** is the biggest gap from "double-click and forget".
  `--windows-hide-console` hides it, but then there is no way to stop the server at all without a
  tray icon or some other control. Bun has no tray API of its own, so that means a native helper
  or a wrapper.
- **Updates.** The update check (ADR-0038) would tell the user a release exists. Replacing a
  running `.exe` on Windows means stopping it first.

## 7. What productising each route would take

| Route | Rough size | What it involves |
| --- | --- | --- |
| From-source docs | S (1–2 days) | Docs pages per OS and service examples. No product change. |
| Windows fixes | M (2–4 days) | Release SQLite handles on close; fix the leaked `fetch` stub and the small tests in §3.2; add `.gitattributes`; add a `windows-latest` job to CI. |
| Single-file builds, release workflow | L (1–2 weeks) | The registry's compiled form and the injected worker and asset paths (a short ADR against ADR-0031); a release job that cross-compiles every target and smoke tests each natively. |
| Making the single file a double-click install | M, plus signing | A data directory by OS convention; a first-run answer to ADR-0015 §1 (an ADR); listening on localhost; opening the browser; a way to stop it. Signing adds the Apple Developer Program and notarisation (USD 99 a year), and on Windows an OV certificate with an HSM or cloud key, or Artifact Signing through an organisation. Signing on Windows still leaves a reputation period. |

## 8. Not tested

- An interactive double-click on any OS: runners have no desktop session, so the SmartScreen,
  Gatekeeper and firewall behaviour above comes from the vendors' documentation, not observation.
- `bun-linux-arm64` and `bun-darwin-x64` binaries were built but not run.
- Windows on arm64.
- Any plugin that talks to a real service, inside a compiled binary. The smoke test's applet uses
  local files only, though the Windows `fetch` probe and the from-source run cover the pieces.
- Memory use of the compiled binary under load, and the soak (ADR-0031 mitigation 6) on Windows.

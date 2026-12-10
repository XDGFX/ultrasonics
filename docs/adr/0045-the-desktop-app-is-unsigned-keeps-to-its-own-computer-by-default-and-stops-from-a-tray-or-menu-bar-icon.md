# ADR-0045 — The desktop app is unsigned, keeps to its own computer by default, and stops from a tray or menu bar icon

**Status:** Accepted (Cal, 2026-12-10). §10 superseded for the auto-updater by ADR-0047
**Date:** 2026-12-10
**Builds:** ADR-0043 §3 (a desktop build listens only on its own computer by default)
**Builds on:** ADR-0044 (the single-file build), ADR-0018 §4 (interrupted runs), ADR-0038 (the update check)
**Research:** `docs/research/bare-metal-and-single-file-builds.md` §6, `docs/research/desktop-tray-icon.md`
**Spec:** [Spec: the desktop app](https://github.com/XDGFX/ultrasonics/issues/369)

## Context

Docker Compose suits a home server, not someone who wants ultrasonics on their own computer. A compiled file double-clicked today has a console window as its only control, keeps its data wherever it was started from, opens no browser, listens on every network, and on Windows can't be stopped without cutting off a run (research §6).

Bun has no tray API. Calling the OS through `bun:ffi` gives a Windows notification-area icon and a macOS menu bar icon in-process. On macOS it is the only route that also lets a quit and logout drain runs, because the process becomes a real `NSApplication` (tray research §3). `bun:ffi` is labelled experimental.

Code signing costs a yearly fee on each OS, and on Windows doesn't remove the warning until a reputation builds. An individual in Australia can't use Microsoft's cheaper service (research §6.1).

## Decision

1. **The desktop app is one file per target:**
   - Windows x64: an `.exe` with no console;
   - macOS arm64 and x64: an `ultrasonics.app`, zipped. It lives in the menu bar only: the bundle is a background app (`LSUIElement`), with no Dock icon;
   - Linux x64 and arm64: a plain binary, run from a terminal.

   Docker Compose stays the other supported route. Running from source is not documented.
2. **Nothing is code-signed or notarised, ever.** The install page tells people how to get past each OS's warning. On macOS the bundle is signed ad hoc (free, no identity), because a quarantined bundle with a broken signature is reported as damaged with no way past.
3. **Data lives in the OS's per-user data folder:** `%LOCALAPPDATA%\ultrasonics`, `~/Library/Application Support/ultrasonics`, `$XDG_DATA_HOME/ultrasonics`. `DATA_DIR` still wins. The log is a file there, since there's no console.
4. **One instance.** A lock file holds the running app's process and address. A second launch that finds it answering opens the browser and exits. On macOS, double-clicking the running app again sends it the OS's own reopen event, which does the same.
5. **It opens the browser** on `http://127.0.0.1:<port>/` once the server listens.
6. **It listens on `127.0.0.1`, port 5200, by default.** 5200 is the server's default port on every route, not a desktop exception, because macOS's AirPlay Receiver holds 5000.
   - **Network access**, a setting only the desktop app offers, opens it to every interface from the next start. `HOST` in configuration overrides it.
   - While the server listens only on loopback, it refuses a request whose `Host` header isn't this computer's own name, so a web page can't reach it through DNS rebinding.
   - The image keeps every interface, and keeps port 5000 inside the container, because a v1 install maps 5000 and a tag-only upgrade must keep working (ADR-0043). The shipped compose files publish it on the host as 5200.
7. **The tray and menu bar use `bun:ffi`, in-process, on both OSes.**
   - On Windows the tray runs in its own `Worker`, which owns its window, so the server keeps answering while the menu is open.
   - On macOS AppKit must stay on the main thread. An open menu may pause the server for as long as a person holds it, and that is accepted: runs keep going in their workers, requests wait rather than fail, and by default only that person's computer can reach it.
8. **Every way to stop it drains runs, through the same stop `SIGINT` uses:**
   - Windows: **Exit ultrasonics**, and signing out or shutting down, up to the 5 seconds Windows allows;
   - macOS: **Quit ultrasonics** from the menu bar, ⌘Q where it applies, and logout, all through `applicationShouldTerminate:`;
   - Linux: Ctrl+C or `SIGTERM`, as today.

   A kill still leaves the run `interrupted` (ADR-0018 §4).
9. **A fatal start error is shown in a native message box** on Windows and macOS, as well as logged.
10. **Start at login is out of scope** for now, and so is any installer or auto-updater. The update check (ADR-0038) tells the user, and they replace the file.

## Considered options

- **Signing** (Apple Developer Program, a Windows OV certificate, Microsoft's Artifact Signing). Rejected: a yearly cost for a free tool, Windows still warns until reputation builds, and Artifact Signing isn't open to an individual in Australia.
- **The OS's scripting host as a hidden child** (PowerShell, JXA). Kept as the fallback. It breaks under Constrained Language Mode, a hidden PowerShell child looks like malware, and on macOS it leaves a quit and logout unable to drain.
- **A prebuilt helper binary or a framework** (Go systray, Electrobun, tauri's `tray-icon`). Rejected: a second unsigned executable or a native library per OS, for two menu items.
- **Listening on every interface, as the image does.** Rejected: with no login, a laptop on a shared network would hand its accounts to the room.
- **Port 5000, as v1 used.** Rejected as the default on every route: macOS's AirPlay Receiver holds it, so the app on a Mac, and Docker Desktop publishing 5000 on a Mac, fail to start. Only the in-container port stays 5000, so a v1 compose file's `5000:5000` keeps working.
- **A Dock icon on macOS.** Rejected: the app is a background server, and the menu bar icon is its control. The Dock would add a second icon and a second way to quit, for nothing to show.
- **Re-listening at once when network access changes.** Rejected: `Bun.serve` can't move in place, and re-listening cuts every open run stream, for a change made rarely.
- **The Windows tray on the main thread.** Rejected: the menu blocks the JS thread for as long as it's open, and moving it to a Worker is cheap.

## Consequences

- `bun:ffi`'s experimental label is the main risk. The desktop smoke tests, tray and menu bar included, gate every Bun upgrade beside ADR-0031's soak. The server doesn't depend on `bun:ffi`, so a regression loses the icon, not the data.
- Every Windows release starts with no SmartScreen reputation, so each update shows "Windows protected your PC" again.
- An ad-hoc signature changes with each build, so macOS may ask again for any folder access a local plugin needed.
- On Windows the key file's `0600` mode does nothing. The user's profile folder, which other users can't open, protects it instead, and nothing more is done (#382).
- A runner can't click a tray. Each release's icons, warnings and logout behaviour are checked by a person, at least once, before the install page promises them.

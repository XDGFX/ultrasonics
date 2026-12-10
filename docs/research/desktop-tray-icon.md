# Research: a tray icon and menu bar icon for the single-file app

**Date:** 2026-12-10
**Informs:** how the desktop build (ADR-0043 §3, and `bare-metal-and-single-file-builds.md` §5
and §6.3) gives the user a way to open and stop ultrasonics once the console window is gone.
**Versions:** Bun **1.4.2** (the repo's pin) on GitHub's `windows-latest` (Windows Server 2025,
10.0.26100, Windows PowerShell 5.1.26100) and `macos-latest` (macOS 26.7.2, arm64) runners, plus
local macOS 26.6.1 arm64.
**Evidence:** the branch `spike/desktop-tray`, archived as the tag `archive/spike-desktop-tray`.
The prototypes are in `scripts/spike/tray/`; the workflow is
`.github/workflows/spike-desktop-tray.yml`. CI run:
<https://github.com/XDGFX/ultrasonics/actions/runs/48435145211>.

## 1. Question

The desktop build hides the console (`--windows-hide-console`) and so needs another control. Bun
has no tray API. What is the best way, with no code signing, to show:

- on Windows, a notification-area icon whose right-click menu has "Open ultrasonics" and "Exit
  ultrasonics", where Exit drains runs the way SIGINT does today (`packages/server/src/main.ts`);
- on macOS, the same two items from a menu bar icon, for an `ultrasonics.app` bundle, and a clean
  quit from the Dock as well?

Linux stays a plain binary run from a terminal.

## 2. Verdicts

| Candidate | Windows | macOS | Verdict |
| --- | --- | --- | --- |
| **`bun:ffi` straight to the OS** (Shell_NotifyIconW; NSStatusItem through the Objective-C runtime) | Works, compiled with `--windows-hide-console`. Icon up in 12 ms. | Works, compiled and inside an `.app`. Also catches Dock Quit. | **Recommended on both.** No second process, no second binary, nothing for antivirus to read. |
| **The OS's scripting host** as a hidden child (PowerShell + WinForms; `osascript -l JavaScript`) | Works, compiled. Ready in 250 to 660 ms. Exits when the parent dies. | Works, compiled. Ready in 110 to 510 ms. Exits when the parent dies. | Fallback. Fine on a home PC; fails under Constrained Language Mode, looks like malware to a heuristic, and on Mac leaves Dock Quit broken. |
| **A prebuilt helper binary** (Go systray and its npm wrappers) | Not tried. | Not tried. | Rejected. The npm helpers are stale and x86-64 only; the maintained Go fork needs a Go and Xcode build per OS, and adds a second unsigned executable. |
| **Something else** (Electrobun, tauri's `tray-icon`, `zserge/tray`) | Not tried. | Not tried. | Rejected. Electrobun is not a single file; the others need a native library built per OS for no gain over calling the OS directly. |
| **Do nothing on Mac** (plain executable in the `.app`) | n/a | Tested: a quit Apple event times out after 20 s and the process gets no signal at all. | Not acceptable: Dock Quit and logout cannot drain runs. |

## 3. Evidence

### 3.1 `bun:ffi` straight to the OS

**What Bun says.**

- `bun:ffi` "is **experimental**, with known bugs and limitations. Do not rely on it in
  production" ([Bun FFI](https://bun.com/docs/runtime/ffi.md)). This is the main risk of the
  recommendation.
- `JSCallback` exists "so native code can call back into your JavaScript". Its `threadsafe` option
  is for calls from another thread, and makes the call asynchronous ("the C side must treat the
  callback as returning `void`"). Both uses here call back on the JS thread, synchronously, so
  neither needs `threadsafe` ([Bun FFI](https://bun.com/docs/runtime/ffi.md)).
- Bun documents nothing about a callback re-entering JS from inside a blocking native call (a
  WndProc during `DispatchMessageW`, or an IMP during an AppKit call). The open issue
  [oven-sh/bun#48156](https://github.com/oven-sh/bun/issues/48156) asks Bun to list the known bugs
  for exactly this case, with no reply yet. The spike exercised it: 23 nested WndProc calls on
  Windows, with no fault.
- Known callback crashes are all about other threads or GC of 64-bit arguments, and are closed:
  [#33840](https://github.com/oven-sh/bun/issues/33840),
  [#28113](https://github.com/oven-sh/bun/issues/28113),
  [#35406](https://github.com/oven-sh/bun/issues/35406). No Windows-specific callback issue
  turned up.
- `--windows-hide-console` "Hide[s] console window (for GUI apps)", and works when
  cross-compiling; `--windows-icon` needs a Windows host
  ([Bun executables](https://bun.com/docs/compiler/executables.md),
  [Arguments.rs](https://github.com/oven-sh/bun/blob/1123701633817ce5256b981d3cd266dbdface9ce/src/runtime/cli/Arguments.rs#L2919-L2946)).
  It sets the PE subsystem to GUI
  ([StandaloneModuleGraph.rs](https://github.com/oven-sh/bun/blob/1123701633817ce5256b981d3cd266dbdface9ce/src/standalone_graph/StandaloneModuleGraph.rs#L2587-L2588)).
  Checked on a 1.4.2 cross-compile from macOS: subsystem 3 (console) without the flag, 2 (GUI)
  with it.

**Windows (`scripts/spike/tray/win-ffi.ts`).** About 200 lines: `RegisterClassExW` with a
`JSCallback` as the WndProc, a hidden top-level window, `CreatePopupMenu`, `Shell_NotifyIconW`,
and a 50 ms `setInterval` that drains `PeekMessageW`. On the runner, from source and compiled with
`--windows-hide-console --windows-icon`:

- `Shell_NotifyIconW(NIM_ADD)` returned 1; the icon was up 12 to 15 ms after start.
- `ExtractIconExW` on the executable found the `--windows-icon` icon, so no `.ico` has to be
  extracted to disk. (Bun 1.4.5 has a related bug, fixed but not released, where the icon is not
  at resource ID 1: [#49683](https://github.com/oven-sh/bun/issues/49683). `ExtractIconExW` by
  index was unaffected on 1.4.2.)
- `Bun.serve` answered a `fetch` while the pump ran.
- A simulated right-click opened the real menu through `TrackPopupMenu`. A `WM_TIMER` reached the
  WndProc inside the menu's modal loop and closed it with `EndMenu`; control came back to JS.
- Posted `WM_COMMAND`s for both items reached JS. Exit ran the stand-in drain, `NIM_DELETE`
  returned 1, and the process exited 0.
- **While the menu is open, the JS thread is blocked**: a 100 ms timer set before the menu fired
  after 1,507 ms. HTTP requests stall for as long as the user holds the menu open. Runs on worker
  threads are not affected.

Microsoft's rules the prototype follows:

- The window must be top-level, not `HWND_MESSAGE`: a message-only window "does not receive
  broadcast messages"
  ([window features](https://learn.microsoft.com/en-us/windows/win32/winmsg/window-features)),
  and Explorer announces a restart (and on Windows 10 a DPI change) by broadcasting
  `TaskbarCreated`, after which apps must "add them again"
  ([taskbar](https://learn.microsoft.com/en-us/windows/win32/shell/taskbar)).
- "the current window must be the foreground window before the application calls
  TrackPopupMenu", then post `WM_NULL` afterwards
  ([TrackPopupMenu](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-trackpopupmenu)).
- Because the app now owns a window, Windows' logoff and shutdown messages
  (`WM_QUERYENDSESSION`, `WM_ENDSESSION`) can reach it and trigger the drain. Not tested.

**macOS (`scripts/spike/tray/mac-ffi.ts`).** About 170 lines: `objc_msgSend` called through
`CFunction` with one exact prototype per call shape (arm64 requires this), a class registered at
runtime whose methods are `JSCallback`s, `NSApplication` with the accessory activation policy,
an `NSStatusItem` and `NSMenu`, and a 50 ms `setInterval` that drains
`nextEventMatchingMask:untilDate:inMode:dequeue:` in place of `[NSApp run]`, which never returns.
On the runner and locally, from source, compiled, and compiled inside an `.app` with
`LSUIElement`:

- The status item was up in 60 to 215 ms.
- `Bun.serve` answered while the pump ran.
- `performActionForItemAtIndex:` on both items reached the JS target; Exit drained and exited 0.
- **A quit Apple event**, which is what Dock Quit sends, reached the JS
  `applicationShouldTerminate:` delegate method, which started the drain and exited 0. Returning
  `NSTerminateCancel` makes the sender see "User canceled (-128)"; the real build should return
  `NSTerminateLater` and reply once drained.
- Not checked: whether opening the real menu blocks the JS thread as on Windows. AppKit tracks a
  menu in a nested loop on the main thread, so expect the same stall.

Apple's side:

- `statusItem(withLength:)` does not retain the item: "you need to retain it. Otherwise, the
  object is removed from the status bar"
  ([NSStatusBar](https://developer.apple.com/documentation/appkit/nsstatusbar/statusitem(withlength:))).
  Holding the pointer in a module variable is enough, as long as nothing releases it.
- `NSView` and its descendants "must be used only from the main thread"
  ([thread safety summary](https://developer.apple.com/library/archive/documentation/Cocoa/Conceptual/Multithreading/ThreadSafetySummary/ThreadSafetySummary.html)),
  which rules out moving the Mac tray into a Bun `Worker`.
- Accessory activation policy "doesn't appear in the Dock and doesn't have a menu bar" and
  matches `LSUIElement` = 1
  ([accessory](https://developer.apple.com/documentation/appkit/nsapplication/activationpolicy-swift.enum/accessory)).
  `LSUIElement` apps also stay out of the Force Quit window
  ([Launch Services keys](https://developer.apple.com/library/archive/documentation/General/Reference/InfoPlistKeyReference/Articles/LaunchServicesKeys.html)).
- The quit event goes to the delegate's `applicationShouldTerminate:`
  ([Scriptable Cocoa apps](https://developer.apple.com/library/archive/documentation/Cocoa/Conceptual/ScriptableCocoaApplications/SApps_handle_AEs/SAppsHandleAEs.html)).
- No entitlement is documented for a status item.

### 3.2 What a plain executable in an `.app` gets on quit

`scripts/spike/tray/mac-plain.ts` logs every catchable signal. Wrapped in an `.app` and launched
through LaunchServices (`open`), on the runner and locally:

- `lsappinfo` lists it as a running app.
- `tell application id "…" to quit` waited 20 s and failed with "AppleEvent timed out (-1712)".
- The process received no signal and kept running.

So Dock Quit cannot stop it cleanly. Apple confirms quit is "cooperative": the app gets "a 'Quit
request'. It did not HAVE to quit"
([Apple DTS, forum thread 762368](https://developer.apple.com/forums/thread/762368)). At logout,
"loginwindow first tries to quit the process using a 'quit' Apple event; if that fails it
terminates the program by sending it a SIGKILL signal"
([TN2083](https://developer.apple.com/library/archive/technotes/tn2083/_index.html)), so a run in
progress would be marked `interrupted` on next start. Apple's docs don't say which signal Force
Quit sends. The `bun:ffi` route fixes all of this for free, because the process becomes a real
`NSApplication`.

### 3.3 The OS's scripting host as a hidden child

**Windows: PowerShell + `System.Windows.Forms.NotifyIcon`
(`scripts/spike/tray/win-ps.ts`).** A 40-line script passed with `-Command`, using a WinForms
`Timer` to poll an async read of raw stdin (`Console.In.ReadLineAsync` is synchronous on .NET
Framework). Spawned with `windowsHide: true`
([Bun child processes](https://bun.com/docs/runtime/child-process.md)). On the runner:

- From source and compiled with `--windows-hide-console`: `ready` after 657 ms cold and 254 to
  299 ms warm; both simulated clicks came back as `open` and `exit`; the helper exited 0 on `quit`.
- With the parent killed (`Stop-Process -Force`), the helper saw EOF and was gone within 4 s.

What still ships, and what blocks it:

- Windows PowerShell 5.1 "ships in Windows", is "subject to the Windows support lifecycle", and
  only 2.0 has been removed
  ([what is Windows PowerShell](https://learn.microsoft.com/en-us/powershell/scripting/what-is-windows-powershell),
  [removed features](https://learn.microsoft.com/en-us/windows/whats-new/removed-features)).
  .NET Framework 4.8 or 4.8.1 is installed by default on Windows 10 22H2 and Windows 11, "with no
  plans to remove it"
  ([.NET Framework versions](https://learn.microsoft.com/en-us/dotnet/framework/install/versions-and-dependencies)).
- Execution policy only governs script files. It "isn't a security boundary", and Restricted
  "Permits individual commands, but doesn't allow scripts"
  ([about_Execution_Policies](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_execution_policies?view=powershell-5.1)).
  Text passed with `-Command` is not a script file, so the policy doesn't apply; a temp `.ps1`
  would need `-ExecutionPolicy Bypass`, which Group Policy can override.
- **Constrained Language Mode breaks it.** Under AppLocker or App Control (WDAC), PowerShell runs
  constrained, where `New-Object` works "only on allowed types" and `Add-Type` can't load
  arbitrary code
  ([about_Language_Modes](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_language_modes?view=powershell-5.1)).
  WinForms is not on the list. Common on managed work PCs, rare at home. Smart App Control is
  built on App Control, but Microsoft doesn't say whether it constrains PowerShell
  ([App Control](https://learn.microsoft.com/en-us/windows/security/application-security/application-control/app-control-for-business/appcontrol)).
- **Antivirus.** AMSI scans PowerShell "scripts, interactive use, and dynamic code evaluation"
  ([AMSI](https://learn.microsoft.com/en-us/windows/win32/amsi/antimalware-scan-interface-portal)),
  so Defender reads the script; a plain NotifyIcon script has nothing to flag. The pattern around
  it is the risk: MITRE lists `powershell.exe -WindowStyle Hidden` under Hidden Window
  ([T1564.003](https://attack.mitre.org/techniques/T1564/003/)) and base64 commands under Command
  Obfuscation ([T1027.010](https://attack.mitre.org/techniques/T1027/010/)). An unsigned exe with
  no reputation that starts a hidden PowerShell is exactly what behavioural detection and EDR
  products look for. The prototype avoids `-WindowStyle Hidden` and `-EncodedCommand` (it uses
  `CREATE_NO_WINDOW` through `windowsHide` and plain `-Command`), but that only removes the
  loudest signals. Defender's ASR rules are off unless configured, even on Home
  ([ASR](https://learn.microsoft.com/en-us/defender-endpoint/attack-surface-reduction)).
  **Not measured:** the runner's Defender had real-time protection and behaviour monitoring off,
  so its empty detection log proves nothing.

**macOS: JXA (`scripts/spike/tray/mac-jxa.ts`).** A 45-line script run by
`/usr/bin/osascript -l JavaScript -e`, using `ObjC.registerSubclass` for the menu target and
`readInBackgroundAndNotify` on stdin under `[NSApp run]`. On the runner and locally:

- `ready` after 110 to 510 ms; both simulated clicks came back; it exited 0 on `quit`.
- With the parent killed by SIGKILL, the helper saw EOF and exited.
- One trap: the bridge wraps `NSData.length`, so `data.length === 0` is never true. Compare with
  `Number(data.length)`; the first version spun forever on EOF.

Against it:

- Apple's JXA documentation stops at the 2015 release notes. They document `ObjC.import` and
  `ObjC.registerSubclass`, but not `NSApplication`, run loops or status items
  ([JXA 10.10 notes](https://developer.apple.com/library/archive/releasenotes/InterapplicationCommunication/RN-JavaScriptForAutomation/Articles/OSX10-10.html)).
  It still works on macOS 26 and nothing deprecates it, but nothing promises it either.
- It leaves the main binary a plain executable, so §3.2 still applies: Dock Quit and logout
  can't drain. With `LSUIElement` there is no Dock tile to quit from, but logout still kills it.
- `osascript` is Apple-signed, and a script that only uses the ObjC bridge sends no Apple events,
  so it needs no Automation consent
  ([NSAppleEventsUsageDescription](https://developer.apple.com/documentation/bundleresources/information-property-list/nsappleeventsusagedescription)).
  It should add no Gatekeeper prompt, but Apple doesn't say so.

### 3.4 A prebuilt helper binary

| Project | Licence | State | What it ships |
| --- | --- | --- | --- |
| [getlantern/systray](https://github.com/getlantern/systray) (Go) | Apache-2.0 | Last commit 2023-11; 97 open issues, including Windows 11 and Apple Silicon | Source; cgo on every OS |
| [fyne-io/systray](https://github.com/fyne-io/systray) (Go fork) | Apache-2.0 | Active (v1.12.2, 2026-06; commits in 2026-12) | Source; cgo on macOS (needs Xcode), pure Go on Windows |
| npm [`systray2`](https://registry.npmjs.org/systray2) | MIT | Last publish 2021-10 | Prebuilt Go helpers, about 3.6 to 4.2 MB each; **macOS x86-64 only**. JSON lines over stdin/stdout |
| npm [`systray`](https://registry.npmjs.org/systray) | MIT | Last publish 2018-05 | Prebuilt helpers, x86-64 only |
| npm [`trayicon`](https://registry.npmjs.org/trayicon) | MIT | Last publish 2022-05 | Windows only; a 31 KB .NET exe, XML over a localhost TCP port |

Against it:

- Nothing on npm is maintained and native on Apple Silicon. The maintained option means building
  fyne-io/systray with Go per OS, with Xcode for the Mac half, in the release workflow.
- It is a second executable to extract at runtime (to `%LOCALAPPDATA%` or `Application Support`).
  It wouldn't add a second SmartScreen prompt, because a file written by the app carries no
  Mark of the Web; that is inference, not tested. But an unsigned exe that drops and runs another
  unsigned exe is the dropper pattern, which is worse for heuristics than either other route.
- On Apple Silicon "any executable must be signed", though "a simple ad-hoc signature is
  sufficient" ([Big Sur notes](https://developer.apple.com/documentation/macos-release-notes/macos-big-sur-11_0_1-universal-apps-release-notes)).
  Go's linker signs ad hoc, so this is manageable, but it's another thing to get right.
- No issue in any of these repos mentions antivirus false positives (titles and bodies searched,
  not comments).

### 3.5 Anything else

- **Electrobun** ([repo](https://github.com/blackboardsh/electrobun)) is a Bun desktop framework
  with a real `Tray` API, MIT. Its output is a self-extracting `.app` and a Windows setup with a
  separate launcher, not a single file
  ([bundling docs](https://github.com/blackboardsh/electrobun/blob/HEAD/docs/src/content/docs/electrobun/guides/bundling-and-distribution.mdx)).
  Its tray sits in a 2.3 MB native library behind an undocumented FFI surface, and has open
  Windows bugs (menu clicks doing nothing, #649). Not worth it for two menu items.
- **[tauri-apps/tray-icon](https://github.com/tauri-apps/tray-icon)** (Rust, MIT or Apache-2.0)
  and **[zserge/tray](https://github.com/zserge/tray)** / **[dmikushin/tray](https://github.com/dmikushin/tray)**
  (C, MIT) would each need a `.dll` and `.dylib` built per OS and loaded with `bun:ffi`. That is
  the same FFI risk as §3.1, plus a native toolchain and an extracted library.
- **No Bun tray API is coming.** No issue asks for one; the two desktop discussions have no
  maintainer reply ([#790](https://github.com/oven-sh/bun/discussions/790),
  [#22473](https://github.com/oven-sh/bun/discussions/22473)).

## 4. Recommendation

**Windows: `bun:ffi` to `Shell_NotifyIconW`, in-process.** It is verified in a compiled
`--windows-hide-console` binary, adds no process or file, takes its icon from the exe, and gives
the app a window that Windows' logoff and shutdown messages can reach. Keep the PowerShell helper
as the fallback if `bun:ffi` regresses; the prototype shows it works. To stop the menu stalling
HTTP, a later step could move the window and a blocking `GetMessageW` loop into a Bun `Worker`
(Win32 windows belong to the thread that creates them). That is untested.

**macOS: `bun:ffi` to `NSStatusItem`, in-process, with an `applicationShouldTerminate:`
delegate.** It is the only route that also makes Dock Quit and logout drain runs, and it is
verified compiled inside an `.app`. JXA works as a menu bar helper but leaves the quit problem
open, so it is the weaker fallback.

**Shared shape.** A small `desktop-tray` module with one interface (`start({ onOpen, onExit })`,
`stop()`) and one implementation per OS behind it, called from the desktop entry point. Both Exit
and the OS quit paths call the same `stop()` that SIGINT calls today. Linux gets nothing.

**Confidence:** medium-high on the plumbing (each piece ran in a compiled binary on the real OS);
medium on the whole, because `bun:ffi` is labelled experimental and nobody has clicked the icon
yet.

## 5. What it would cost

| Piece | Size | What it involves |
| --- | --- | --- |
| Windows tray module | S (1 to 2 days) | Port `win-ffi.ts`: `TaskbarCreated`, `WM_ENDSESSION`, double-click to open, a tooltip, `close()` on the callbacks. A CI smoke test like the spike's. |
| Mac tray module | S (1 to 2 days) | Port `mac-ffi.ts`: a template image for the icon, `NSTerminateLater` plus `replyToApplicationShouldTerminate:`, the smoke test. |
| `.app` packaging | S (1 day) | `Info.plist` (with or without `LSUIElement`), an `.icns`, a release job that assembles and zips the bundle. |
| Wiring and docs | S | The shared interface, the desktop entry point, "where's the icon" notes (Windows 11 may put a new icon in the overflow; users drag it out or use Settings › Personalisation › Taskbar › Other system tray icons: [Microsoft support](https://support.microsoft.com/en-us/windows/customize-the-taskbar-in-windows-0657a50f-0cc7-dbfd-ae6b-05020b195b07)). |
| **Total** | **M (about 1 week)** | Moving the Windows tray into a `Worker` would add S, if the menu stall matters. |

## 6. Not tested

- **A real click on either OS.** Runners have no one at the desktop. The spike simulated clicks
  with `PostMessageW`/`WM_COMMAND` and `performActionForItemAtIndex:`, and opened and closed the
  real Windows menu programmatically. Whether the icon appears in the visible tray or overflow,
  and how it looks, was not seen. The Mac status item appeared on a local Mac but was not clicked.
- **Defender, SmartScreen, Smart App Control and EDR** reactions to the hidden PowerShell child:
  the runner's Defender had real-time protection off.
- **Windows logoff and shutdown** (`WM_QUERYENDSESSION`, `WM_ENDSESSION`) and **macOS logout**
  through the FFI routes. The quit Apple event was tested; logout sends the same event, but that
  was not run.
- **Explorer restarting** (`TaskbarCreated`): handled in the prototype, never triggered.
- **Whether the Mac menu blocks the JS thread** while open, as measured on Windows.
- **A crash or kill of the FFI process on Windows**, which leaves no `NIM_DELETE`; the stale icon
  is expected to vanish when the mouse passes over it, but this was not observed.
- **Windows on arm64 and macOS x64.** The Windows struct layouts are x64; arm64 Windows uses the
  same 64-bit layouts, but nothing ran there.
- **Gatekeeper** on the unsigned `.app` from a download: the bundles here were built locally and
  never quarantined.

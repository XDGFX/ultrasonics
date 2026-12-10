# ADR-0047 — The desktop app updates itself when asked, from the release the check found

**Status:** Accepted (Cal, 2026-12-10)
**Date:** 2026-12-10
**Supersedes:** ADR-0045 §10, for the auto-updater only (start at login stays out of scope)
**Builds on:** ADR-0038 (the update check), ADR-0045 (the desktop app), ADR-0018 §4 (stopping drains runs)
**Spec:** [Spec: the desktop app updates itself](https://github.com/XDGFX/ultrasonics/issues/400)

## Context

ADR-0045 §10 left updating to the user: the update notice links the release, and they replace the
file by hand. On Windows and macOS that means the unsigned-app warnings again, every release, and
it's the step a beta tester is least likely to take.

## Decision

1. **The desktop app's update notice has an update and restart button.** Pressed, the app
   downloads its own platform's file from the release the update check found, checks it against
   that release's `SHA256SUMS`, swaps it in for the running app, stops as quit does (runs drain
   first), and starts the new one.
2. **It downloads only what the check offered.** The server builds both addresses from the stored
   release tag and the platform's fixed file name, on `github.com/XDGFX/ultrasonics/releases`. The
   browser names no URL and no version, so the endpoint can't be pointed elsewhere. A file that
   doesn't match its checksum is discarded, and the running app is left as it was.
3. **It is a request the user makes**, so it isn't the unprompted request ADR-0038 limits, and the
   download sends nothing about the install, as the check doesn't.
4. **Only the desktop app updates itself.** A Docker install can't replace its own image: its
   notice shows the `docker compose pull` line instead.
5. **The swap is a rename.** macOS moves the running `.app` aside and the new one into its place.
   Windows renames the running `.exe` aside, which it allows, and writes the new one at its name.
   Linux renames over the binary. The old copy is deleted by the next start.

## Rejected

- **Download only, swap by hand.** Half the job: the user still quits and replaces the file.
- **A separate updater process or installer.** The app already stops cleanly and can be renamed
  while running on every platform it ships for; a second program is more to sign and ship.
- **Updating without asking.** A run or a connection in progress is the user's, and an update
  should be something they chose.

## Consequences

- Signing stays out of scope (ADR-0045). A file the app fetched itself carries no quarantine or
  Mark of the Web, so the new version opens without the first-run warnings; the checksum is what
  stands in for a signature, and it's only as trustworthy as the GitHub release it came from.
- A release whose files or `SHA256SUMS` are missing can't be installed in the app; the notice says
  so and links the release.

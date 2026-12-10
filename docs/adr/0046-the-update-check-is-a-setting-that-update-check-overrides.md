# ADR-0046 — The update check is a setting, which `UPDATE_CHECK` overrides

**Status:** Accepted (Cal, 2026-12-10)
**Date:** 2026-12-10
**Amends:** ADR-0038 (the switch only; what the check sends and where is unchanged)
**Builds on:** ADR-0043 §2 (a setting in the UI that configuration overrides)
**Spec:** [Spec: start from an applet, and connect services as you go](https://github.com/XDGFX/ultrasonics/issues/392)

## Context

ADR-0038 made `UPDATE_CHECK=off` the only way to stop the update check. Settings says so in prose,
which helps a Docker install and nobody else: the desktop app has no file to set it in. Nor is there
a way to check now, so a self-hoster waits up to a day to learn of a release they've heard about.

## Decision

1. **The update check is a setting, on by default**, stored with the instance's settings and
   switched on the settings screen.
2. **`UPDATE_CHECK`, when set, overrides it**, and the screen shows the switch as set by
   `UPDATE_CHECK`, as ADR-0043 §2 does for the auth source. Configuration stays authoritative for
   anyone who sets it, and a value other than `on` or `off` still refuses boot.
3. **Settings has a check now button.** It runs one check as ADR-0038 defines it, and says whether
   a newer release exists, the install is up to date, or the check failed. It works with the
   setting off: a check someone asked for is not the unprompted request ADR-0038 limits.
4. **A release still settling is checked again once it has settled.** ADR-0038 skips a release for
   its first hour, and the next attempt was a day later even when the only newer release was
   minutes from settling. Now the record keeps when that release settles, and the next attempt
   comes then, across a restart too. An open page also reads the instance again when it comes back
   into view and every 15 minutes, so a release found while it was open shows without a reload.

Everything else in ADR-0038 stands: the one source, the headers, no identifying data, and only for
`bootstrapped` and `proxy`.

## Rejected

- **Keeping it in configuration only.** The desktop app can't reach it, and settings already
  stores choices of this kind.
- **Check now only while the setting is on.** Someone who turned the daily check off can still
  want to ask once, and asking is their own request.

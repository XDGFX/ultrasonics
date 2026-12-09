# ADR-0043 — Self-host starts on defaults, and the auth source is a setting

**Status:** Accepted (Cal, 2026-12-09)
**Date:** 2026-12-09
**Supersedes:** ADR-0015 §1 (no silent default for a security setting) and §2's "required"
**Amends:** ADR-0009 §6 (the encryption key is required)
**Research:** `docs/research/bare-metal-and-single-file-builds.md` §6.2

## Context

ADR-0015 §1 made every setting that decides a security property required: unset, the app exits
and explains the choices. ADR-0009 §6 did the same for `ENCRYPTION_KEY`. Both assumed a Docker
install, where the compose file fills the lines in.

That rule now costs more than it buys. A v1 user who changes only the image tag gets a container
that exits in a loop. A single-file desktop build would have nowhere to read the two settings from.
And with no login, whoever reaches the page already controls every connected account and applet, so
keeping the auth source out of the UI protects nothing.

## Decision

1. **`ENCRYPTION_KEY` defaults to `auto`.** Unset now means what `auto` meant: a key generated on
   first run and kept, `0600`, beside the database. A key given in configuration still wins. If the
   database already holds encrypted grants and no key can be found, boot still refuses, so a lost
   key is never replaced by a new one that silently breaks every connection. ADR-0009 §6's limit
   stands: `auto` protects a leaked database file, not a compromised host. The install page says to
   back up the whole data folder, which holds the key.
2. **`AUTH_SOURCE` defaults to `bootstrapped`, and is a setting in the UI.** The value is stored
   with the instance's settings. A value in configuration overrides the stored one and the UI shows
   it as fixed, so configuration is always the way back in after a mistake. The exposure banner
   (ADR-0015 §6) is unchanged. `proxy` still needs its trusted addresses.
3. **A desktop build listens only on its own computer by default**, with a setting to open it to
   the network. The Docker image keeps listening on every interface, because its port mapping
   decides who reaches it.

A v1 install whose tag alone is changed now starts and imports, which settles the question Phase 4
left open on what that upgrade does.

## Rejected

- **Asking on first run.** The question is answered by whoever opens the page first, which on an
  exposed server may not be the owner, and it adds a screen for an answer nearly everyone gives the
  same way.
- **Keeping the auth source in configuration only.** With no login it protects nothing, and it keeps
  the desktop build from being configurable at all.

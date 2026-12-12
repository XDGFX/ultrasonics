# ADR-0039 — Tidal ships for self-host only, on the user's own app

**Status:** Accepted (Cal, 2026-12-06)
**Date:** 2026-12-06
**Refines:** ADR-0002 §2 (Tidal among the hosted tier's launch services) and §4 (ship every service
in hosted, gate reactively)

## Context

Tidal's official API can sync playlists: an individual registers an app for free and signs in with
PKCE, no client secret needed (`docs/research/tidal-api.md`). Its terms are the obstacle. The
Developer Guidelines prohibit "enabling the transfer of data to another service" without Tidal's
express written approval, and the Developer Terms license non-commercial use only. A playlist sync
is that transfer, and the hosted tier is commercial. Tidal's route to approval has no working
intake. ADR-0002 lists Tidal among the hosted tier's launch services and says to ship every service
in hosted and gate reactively.

## Decision

**The Tidal plugin ships for self-hosters only, each on a Tidal app they register themselves, and
the hosted catalogue excludes it until Tidal approves in writing.**

- The self-hoster registers their own app and pastes only its client ID (ADR-0005). They accept
  Tidal's terms for it themselves.
- The setup wizard shows Tidal's terms as a notice on the Tidal client form, above the client ID
  field, before anything is entered. The notice is the form's own copy (ADR-0019 §2), so the wizard
  shell is unchanged (ADR-0025 §6).
- The exclusion is written down where the filesystem plugins' is: the **Requirement** paragraph
  under Phase 6 in `docs/plans/roadmap.md`. No flag, catalogue filter or tier check is built, since
  no hosted deployment can run yet.

## Considered options

- **Ship Tidal in hosted and gate reactively, as ADR-0002 §4 says.** Rejected: the hosted tier is
  commercial and would run on one shared app, which the terms forbid outright, not a risk to manage
  after the fact.
- **A catalogue filter or tier flag now.** Rejected: it is hosted-tier machinery for a tier that
  cannot boot, built before Phase 6 designs the catalogue.
- **Don't ship Tidal.** Rejected: self-hosters have asked for it since v1, and each can carry Tidal's
  terms for their own personal, non-commercial use.
- **An acceptance checkbox in the wizard.** Rejected: the user accepts Tidal's terms at Tidal when
  they register the app, and a stored consent flag would change the stored client's shape for a
  record ultrasonics has no use for.

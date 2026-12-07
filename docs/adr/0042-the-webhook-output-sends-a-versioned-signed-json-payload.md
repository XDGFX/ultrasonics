# ADR-0042 — The webhook output sends a versioned, signed JSON payload

**Status:** Proposed
**Date:** 2026-12-07
**Builds on:** ADR-0013 §2 (one grant per account and service), ADR-0020 (outputs return a result),
ADR-0023 (the song dict's shape), ADR-0037 (a failed run is retried once), ADR-0041
**Spec:** [Spec: the webhook output](https://github.com/XDGFX/ultrasonics/issues/341)

## Context

The webhook output tells another program, over HTTP, which playlists a run produced and what is in
them (ADR-0041). A receiver is a script someone writes once and expects to keep working, and it may
run a command, so the request's shape and its proof of origin are a public contract. They are
recorded here so they change only by decision.

## Decision

**One `POST` per run, carrying a versioned JSON payload and signed with HMAC-SHA256.**

- **One request per run**, and only when at least one playlist has songs. An empty playlist is
  left out, so a receiver that mirrors a list never empties it.
- **The payload** is `{ version: 1, delivery, sentAt, applet: { id }, run: { id }, playlists }`.
  `delivery` is a new UUID per request, `sentAt` an ISO 8601 UTC timestamp, and `playlists` each
  sent playlist exactly as the song dict holds it (ADR-0023), with absent fields left out. The
  plugin's page documents it with an example.
- **The version rule:** adding a field keeps `version: 1`, and a receiver must ignore fields it does
  not know. Removing a field, or changing what one means, makes `2`. A song dict change a receiver
  would notice is such a change.
- **The signature:** `X-Ultrasonics-Signature-256: sha256=<hex>`, the lower-case hex HMAC-SHA256 of
  the exact body bytes, keyed by the UTF-8 bytes of the signing secret held in the account's
  `webhook-output` grant. One secret serves every webhook output on the account.
- The request carries `Content-Type: application/json`, the `User-Agent`, `X-Ultrasonics-Delivery`
  and the signature, and no other header. Redirects are not followed.

## Considered options

- **One request per playlist.** Rejected: a listener would run its command once per playlist, not
  once per run.
- **A user-written body template.** Rejected: receivers would come to depend on our template
  language, and there would be one shape per user to support.
- **A bearer token in place of a signature.** Rejected: a token proves nothing about the body, and
  custom headers would need a credential per applet, a new `AuthProvider` shape.
- **An unsigned mode.** Rejected: a listener that runs a command must not run it for anyone on the
  network, and a receiver that doesn't check simply ignores the header.

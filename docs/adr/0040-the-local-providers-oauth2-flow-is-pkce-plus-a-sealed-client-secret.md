# ADR-0040 — The local provider's `oauth2` flow is PKCE plus a sealed client secret

**Status:** Accepted (Cal, 2026-12-06)
**Date:** 2026-12-06
**Refines:** ADR-0005 (a client secret "only where a service leaves no alternative"), ADR-0009 §6
(the credential cipher), ADR-0013 §7 (the operator's own app)

## Context

YouTube is read through the Data API v3 with the user's own Google Cloud project
(`docs/research/youtube-api.md`, spec #259). Every Google client type a server can use is issued a
client secret. A Desktop app client is the one that needs least: a loopback redirect, a refresh
token on every consent, and PKCE, which Google tells it always to use. Google documents its
`client_secret` as "Optional" at the token exchange, but nobody has tested an exchange or a refresh
without it. `LocalAuthProvider` implemented only `oauth2-pkce`, whose client is `{ clientId }`; the
SDK's `oauth2` flow answered `501`, waiting, in #136 decision 2, for a plugin that needs a secret
and for `instance_settings` to hold one encrypted.

## Decision

**The local provider implements `oauth2` as the authorisation code flow with PKCE, plus the
operator's client secret in the code exchange and every refresh. The secret is stored encrypted in
`instance_settings` with the credential cipher.**

- **The flow** is the `oauth2-pkce` flow with `client_secret` added to the `authorization_code` and
  `refresh_token` requests. The S256 challenge and verifier are still sent. The grant document is
  unchanged and never holds the secret; a refresh reads it from the operator's client each time.
  Both OAuth flows run only for a service in the server's endpoint table.
- **The secret is sealed.** A service whose client form has a `clientSecret` field stores its whole
  client under the existing key `oauth-client:<service>` as `{ keyVersion, sealed }`, `sealed`
  being the base64 of the credential cipher's output. A changed `ENCRYPTION_KEY` makes it
  unreadable and throws, as an unreadable grant does. Spotify's and Tidal's `{ clientId }` stay
  plain. There is no table, column or migration.
- **A Desktop client's redirect is always loopback.** For a service marked `redirect: "loopback"`,
  the redirect URI is the wizard's own origin when that is `127.0.0.1` or `[::1]`, and
  `http://127.0.0.1:<port>/services/<service>` for every other origin, HTTPS included, finished by
  pasting the address. Nothing is registered with Google: an unauthenticated request on
  2026-12-06 showed Google accepts a loopback redirect with a path on an unregistered port (#260).

## Considered options

- **A Desktop client with no secret, on `oauth2-pkce`.** No new flow and no stored secret, but it
  rests on an untested reading of "Optional"; if Google's endpoint wanted the secret, every connect
  would fail at its last step. Sending the secret works either way. If a live check shows the
  exchange works without it, moving YouTube to `oauth2-pkce` is a superseding ADR.
- **A Web application client.** Its redirect must be HTTPS or localhost and "cannot be raw IP
  addresses", so an install reached by a LAN address could never use its own, and it needs its
  secret too.
- **The TV and limited-input device flow.** Its polling request requires the same secret, and it
  is a third flow shape with no redirect.
- **An iOS or Android client type,** which has no secret but redirects to a platform URI scheme a
  server can't receive.
- **The secret in plain JSON,** on Google's line that a Desktop client's secret "is obviously not
  treated as a secret". That line is about apps that ship it to every user; here it guards one
  person's project, and every install already has an `ENCRYPTION_KEY`.
- **A new encrypted table or column,** a migration for one row.
- **The secret in the grant document,** which would lose it whenever the grant is replaced and tie
  an operator's value to an account's row.

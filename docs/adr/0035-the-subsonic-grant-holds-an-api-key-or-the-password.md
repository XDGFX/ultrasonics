# ADR-0035 — The Subsonic grant holds an API key or the password itself

**Status:** Accepted (Cal, 2026-12-07)
**Date:** 2026-12-06
**Refines:** ADR-0013 (a grant's shape is the declared fields of its flow)
**Spec:** [Spec: the Subsonic plugin](https://github.com/XDGFX/ultrasonics/issues/256), decisions 2,
3 and 22

## Context

A Subsonic server takes one of two sign-ins (`docs/research/subsonic-api.md` §2). An API key is an
OpenSubsonic extension that Navidrome has and Gonic doesn't. Token authentication sends
`md5(password + salt)` with a salt that is meant to be fresh on every request, so the client must
hold something that makes a valid token each time: the password, or one fixed salt with its token.

ADR-0013 stores a `token` flow's fields as the user entered them, in the grant row that ADR-0009 §6
encrypts. ADR-0019 §3 refuses a transform in a form schema, and `AuthProvider.configure` validates
and stores, with no step that derives one value from another.

## Decision

**The Subsonic grant is a `token` flow of four fields: `serverUrl`, an optional `username`, one
`secret`, and `verifyTls`.**

- A blank `username` makes `secret` an API key. A filled one makes it that user's password.
- The password is stored as entered, inside the encrypted grant, like every other grant's secret.
- The field's copy steers the user to an API key, which leaves ultrasonics holding no password.

Nothing in the `AuthProvider` surface, the credential store or the form renderer changes.

## Consequences

- Whoever holds the encryption key and the database can read the password, and a password the user
  has reused elsewhere is exposed with it. An API key is exposed the same way, but opens only this
  server and can be revoked there.
- The plugin can send a fresh salt with every request, as the API asks.

## Considered options

- **A stored salt and token in place of the password.** Rejected: it needs a transform when the
  form is saved, which ADR-0019 §3 refuses and `configure` has no step for, so it would change the
  auth layer. The pair also signs in to that server exactly as the password does, and fixes the
  salt for good. What it would buy is that a reused password stays unknown, which the API key
  already gives where the server offers one.
- **Separate API key and password fields, or a `method` choice.** Rejected: both allow combinations
  that mean nothing, such as a key and a password together, and need cross-field validation that a
  flat `fields` object can't show (ADR-0019).

# ADR-0038 — The update check is the install's only unprompted outbound request, and it identifies nothing

**Status:** Accepted (Cal, 2026-12-07)
**Date:** 2026-12-06
**Builds on:** ADR-0015 §1 and §2 (no silent defaults for a security setting; `oauth` is the hosted
tier's source), ADR-0033 (betas before 2.0.0)
**Spec:** [Spec: the update checker](https://github.com/XDGFX/ultrasonics/issues/287)

## Context

Until now the server contacted another host only for something the user set up: a service
connection, or an applet's run. A self-hoster learnt of a new release by watching the repository,
and ADR-0033's betas make that worse, since the people running one most need to move to the next.

Telling them means the server makes a request nobody asked for. On a self-hosted tool that is a
promise about what leaves the machine, so it is recorded here and not left to the code.

## Decision

**A self-hosted install asks GitHub's public release list for this repository, at most once a day,
and that is the only request the server makes for itself.** It is on by default (Cal, 2026-12-06),
and `UPDATE_CHECK=off` stops it.

- **The source is `GET https://api.github.com/repos/XDGFX/ultrasonics/releases?per_page=30`**,
  unauthenticated, first page only.
- **The request identifies nothing.** It sets three headers, the same on every install: `Accept`,
  `X-GitHub-Api-Version` and the constant `User-Agent: ultrasonics-update-check`. There is no
  install id, no running version, no account id, no cookie, no token and no body. The install
  compares versions itself. GitHub sees the install's public address and the time, as any HTTPS
  server does.
- **It applies only when `AUTH_SOURCE` is `bootstrapped` or `proxy`.** `oauth` is the hosted
  tier's source (ADR-0015 §2), whose users do not run the install.
- **Any further request the server would make for itself needs an ADR that supersedes this one.**
  That covers telemetry, crash reports, usage counts and a second update source alike.

The default is not the silent kind ADR-0015 §1 bars: it decides no security property, boot logs
what the check contacts and how to stop it, and both compose files carry the line that does. A
value other than `on` or `off` refuses boot, so `UPDATE_CHECK=false` never leaves the check on.

How it runs (the timing, the failure rule, which release is offered) is in
`docs/reference/update-check.md`.

## Considered options

- **Opt-in.** Not chosen: Cal decided the check is on unless turned off, with the boot log and the
  compose files saying what it does.
- **GitHub's `/releases/latest`.** Rejected: it never returns a pre-release, so a beta install
  could not be told of the next beta, and "latest" is GitHub's flag, which a late v1 release could
  hold.
- **The registry's tag list.** Rejected: `ghcr.io` needs an anonymous token request first, its
  tags include the moving ones (`latest`, `beta`, `2`), and it has no release notes to link.
- **An endpoint the project runs.** Rejected: a server to keep up, and a log of every install's
  address that the project would then hold.

## Consequences

- Every install that leaves the check on tells GitHub its address once a day. That is the cost,
  and the reference page says so.
- The feature depends on GitHub's release list keeping its shape and staying anonymous. If either
  changes, installs stop being told and nothing else breaks: every failure is silent.
- An install with no internet access behaves as it did before.
- The project learns nothing from the check: GitHub is the only recipient, and a constant user
  agent tells it neither how many installs exist nor what they run.

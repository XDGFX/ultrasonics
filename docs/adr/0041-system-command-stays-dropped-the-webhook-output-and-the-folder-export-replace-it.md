# ADR-0041 — System command stays dropped; the webhook output and the folder export replace it

**Status:** Accepted (Cal, 2026-12-07)
**Date:** 2026-12-07
**Builds on:** ADR-0015 (the self-host auth source and the exposure banner)
**Spec:** [Spec: the webhook output](https://github.com/XDGFX/ultrasonics/issues/341),
[Spec: the folder export output](https://github.com/XDGFX/ultrasonics/issues/344)

## Context

v1 had a `system command` output that ran `os.system(command)` with a command typed into the
applet. v2 did not port it, and the roadmap gave the hosted tier as the reason: a shell command has
no place on a machine many accounts share (ADR-0002, ADR-0003). That reason is true but it is not
the one that decides the matter, because self-host has no such sharing, and the roadmap's answer
for self-host leaned on a CLI runner and the inbound webhook, neither of which runs a command after
a run.

## Decision

**`system command` is not ported, on self-host either.**

- With the default `AUTH_SOURCE=bootstrapped` a self-host install has no login: anyone who reaches
  the port is the owner (ADR-0015), and people do publish the port, which is why the exposure banner
  exists (ADR-0015 §6). A command field would be remote code execution for every one of them.
- The tools people call live on the host or in other containers, not in ultrasonics' minimal image,
  so a command run inside the container could not reach them anyway.

What people used it for is served by two outputs instead:

- **The webhook output** sends each run's playlists, signed, to an address the user gives (ADR-0042).
  A tool with an HTTP API takes the request directly. A tool with only a command line sits behind
  a small listener the user runs on their host, which checks the signature and runs the command, so
  the command stays outside ultrasonics.
- **The folder export** covers copying music to a player.

The v1 importer keeps skipping and reporting `system command` applets: they hold a command, not an
address. Reversing this decision needs a superseding ADR.

## Considered options

- **Port it for self-host only.** Rejected: on `bootstrapped` it hands a shell to anyone who reaches
  the port, and the tools it would call are not in the image.
- **Port it behind a setting or an environment variable that turns it on.** Rejected: the people who
  publish the port are the ones who would turn it on, and the command still could not reach the
  host's tools.

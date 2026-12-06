# ADR-0036 — The image runs the server as a non-root user chosen by `PUID` and `PGID`

**Status:** Accepted (Cal, 2026-12-07)
**Date:** 2026-12-06
**Refines:** ADR-0017 (v1 users upgrade by changing their Docker image tag)
**Spec:** [Spec: the release image and its tags](https://github.com/XDGFX/ultrasonics/issues/276)

## Context

v1's image ran as root, and so did the Phase 1 image, for one reason: it had to start on a data
directory it did not own. A bind mount that Docker creates on a Linux host is root-owned, and so is
every volume v1 wrote, which ADR-0017 has v2 start on with nothing changed but the image tag.

Running as root has two costs. A plugin runs in a worker of the server's process (ADR-0031), so a
plugin bug writes with root's rights into whatever is mounted. And the playlist files the local
playlists and custom file outputs write into a mounted music folder come out root-owned, which the
person whose folder it is cannot edit.

## Decision

**The container starts as root, and its entrypoint runs the server as the user that `PUID` and
`PGID` name, each `1000` by default.** `packages/server/docker-entrypoint.sh`, started as root:

- reads `PUID` and `PGID`. Unset or blank is `1000`: v1's compose example passes `PUID=${PUID}`,
  which v1 never read and Compose makes an empty string. Any other value that is not a whole number
  stops the container with one line saying so.
- makes `DATA_DIR` and everything in it owned by that user, when it is not already. It changes who
  owns v1's `ultrasonics.db`, never what is in it. If it cannot, it says so in one line and carries
  on, so the server's own error names the file.
- replaces itself with the server, run as that user through `setpriv`. The server is still PID 1
  and still receives `SIGTERM`.

`PUID=0` keeps root. A container started with `user:` is not root, so the entrypoint changes
nothing and runs the server as it is; the data directory is then the operator's to make writable.

## Considered options

- **Stay root.** Rejected for the two costs above.
- **`USER bun` in the Dockerfile.** The usual non-root image, and it needs no entrypoint. Rejected:
  it cannot start on a root-owned directory, so every v1 upgrade and every first run on a bind
  mount Docker created would fail until the operator ran `chown` on the host.
- **`user:` alone, documented.** Rejected for the same reason, and because a compose example that
  only works after a `chown` is a first-run step ADR-0015 §1 promised not to add.
- **Rootless-only: drop every capability and refuse to start as root.** Rejected: it breaks the
  in-place upgrade outright.

## Consequences

- Once installs have data directories owned by user 1000 and the documentation names `PUID` and
  `PGID`, changing the default or the names is a migration.
- An upgrader's playlist files that v1 wrote as root stay root-owned in their music folder, and
  user 1000 cannot replace them. The outputs fail with a permission error naming the file until
  `PUID` and `PGID` are set to the folder's owner, or to `0`. Accepted: imported applets arrive
  disabled (ADR-0017 §3), and the compose files and the migration guide say which to set.
- An upgrader whose v1 compose file already sets real ids gets the server running as that user.
- Rolling back to `:1` still works: v1 runs as root, which reads its database whoever owns it.
- The container still starts as root and holds `CAP_CHOWN`, `CAP_SETUID` and `CAP_SETGID` until the
  entrypoint has run. A read-only root filesystem and dropped capabilities are not attempted.

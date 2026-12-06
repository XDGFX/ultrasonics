# ADR-0033 — The `latest` image tag moves to v2 at 2.0.0, after a beta

**Status:** Accepted (Cal, 2026-12-06)
**Date:** 2026-12-06
**Refines:** ADR-0017 (v1 users upgrade by changing their Docker image tag)

## Context

v1 publishes `ghcr.io/xdgfx/ultrasonics`, and every push to `master` becomes `latest`. ADR-0017 has
a v1 user upgrade in place: the same volume, a new image, and the importer runs once. It never said
which tag a v2 image carries. Anyone running `latest` under an auto-updater gets whatever `latest`
points to without choosing it, and after the import their applets stay idle until they reconnect
each service. Spotify now needs the user's own app.

## Decision

**v2 keeps the image name, and `latest` moves to v2 when 2.0.0 is released.**

- Before 2.0.0, v2 is published only as `2.0.0-beta.N` and `beta`. `latest` stays on v1 throughout.
- At 2.0.0 the tags are `2.0.0`, `2.0`, `2` and `latest`.
- v1 stays available as `1` and as `1.1.1`, the tag of its last release. ghcr.io holds no earlier
  v1 version tag. Rolling back is a tag change, since the importer never touches v1's file
  (ADR-0017, Consequences).
- v1 gets one last release before 2.0.0. Its UI and log say that `latest` is about to become v2 and
  that pinning `:1` stays on v1.

## Considered options

- **`latest` stays on v1 for good, v2 lives at `:2`.** Rejected: it strands every `latest` user on
  an unmaintained v1, and the importer was built for the in-place upgrade.
- **A new image name for v2.** Rejected for the same reason, and it splits the project's pulls and
  links in two.
- **Move `latest` with no beta.** Rejected: the first people to run the importer on real v1
  databases would be the ones who did not choose to.

---
title: ultrasonics
aside: false
---

![ultrasonics](/logo-dark.svg)

::: warning 2.0 is in beta
These pages describe ultrasonics 2.0, published as the `beta` image tag. Some pages are still being written, and things may change before 2.0.0.
:::

ultrasonics syncs your music playlists between the services you use. You build an applet from:

- one or more inputs, which read playlists;
- any modifiers, which change them on the way through;
- one or more outputs, which write them somewhere else.

An applet runs on a schedule, when its webhook is called, or when you run it yourself. Each run shows which playlists were written and which songs were unmatched. ultrasonics runs in Docker on your own machine, and your connections to each service stay there.

## where to start

- **New to ultrasonics?** [Install it with Docker Compose](/install), then read [first run](/first-run).
- **Running version 1?** [Upgrading from v1](/v1/upgrading) takes you through the move, and [what was dropped from v1, and why](/v1/dropped) lists what version 2 no longer has.
- **Choosing what to sync?** [The plugins](/plugins/) say what each service can read and write, and what it needs from you.

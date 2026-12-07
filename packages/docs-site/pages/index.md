---
title: ultrasonics
aside: false
---

![ultrasonics](/logo-dark.svg)

::: warning 2.0 is in beta
These pages describe ultrasonics 2.0, which is in beta and published as the `beta` image tag. Some pages are still being written, and what they describe can change before 2.0.0.
:::

ultrasonics syncs your music playlists between the services you use. You build an applet out of one or more inputs that read playlists, any modifiers that change them on the way through, and one or more outputs that write them somewhere else. An applet runs on a schedule, when its webhook is called, or when you run it yourself, and each run shows which playlists were written and which songs were unmatched. It all runs on your own machine, in Docker, and your connections to each service are kept there too.

## where to start

If you're new to ultrasonics, [install it with Docker Compose](/install), then read [first run](/first-run).

If you're running version 1, [upgrading from v1](/v1/upgrading) takes you through the move, and [what was dropped from v1, and why](/v1/dropped) lists what version 2 no longer has.

If you're choosing what to sync, [the plugins](/plugins/) say what each service can read and write, and what it needs from you.

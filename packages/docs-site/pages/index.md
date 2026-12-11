---
title: ultrasonics
aside: false
---

![ultrasonics](/logo-dark.svg)

::: warning 2.0 is in beta
These pages describe ultrasonics 2.0, published as beta releases of the app and as the `beta` image tag. Things may change before 2.0.0.
:::

ultrasonics syncs your music playlists between the services you use. You build an applet from:

- one or more inputs, which read playlists;
- any modifiers, which change them on the way through;
- one or more outputs, which write them somewhere else.

An applet runs on a schedule, when its webhook is called, or when you run it yourself. Each run shows which playlists were written and which songs were unmatched. ultrasonics runs on your own computer, as an app or in Docker, and your connections to each service stay there.

## where to start

- **New to ultrasonics?** [Download the app](/install#as-an-app) for your Windows PC, Mac or Linux computer, then read [first run](/first-run). Its schedules run while the app is running, with or without its browser tab, but not while your computer is asleep or off. To keep them running on a home server that's always on, [use Docker Compose](/install#with-docker-compose) instead.
- **Running version 1?** [Upgrading from v1](/v1/upgrading) takes you through the move, and [what was dropped from v1, and why](/v1/dropped) lists what version 2 no longer has.
- **Choosing what to sync?** [The plugins](/plugins/) say what each service can read and write, and what it needs from you.

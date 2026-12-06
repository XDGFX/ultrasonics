ultrasonics 2.0 is in beta. It is a rewrite: a new UI, a new matcher, and your own API credentials in place of the proxy that stopped working in 2022.

**`latest` is still v1, and stays v1 until 2.0.0 is released.** The beta is its own tag:

```
ghcr.io/xdgfx/ultrasonics:beta
```

**Before you point it at a v1 install**

- Copy your `/config` directory first. v2 reads v1's `ultrasonics.db` once and never changes it, so going back means putting the old tag back. A copy costs nothing all the same.
- Read [upgrading from v1](https://xdgfx.github.io/ultrasonics/v1/upgrading). In short, changing the tag is not enough, because v2 needs two settings v1 did not have, `ENCRYPTION_KEY` and `AUTH_SOURCE`, and exits without them. Once it starts, your applets are imported disabled. Spotify now needs your own Spotify app, and Last.fm your own API key. An applet that uses Deezer, spotify mixer, system command or a plugin v2 doesn't have is not carried over, and a v1 webhook trigger is dropped. The import report shown on first start lists each one.

**What I'd most like to hear**

- Whether the import got your applets right.
- Any run that fails, or writes something you didn't expect.
- Anything in the docs that was wrong or missing.

**How to report**

- A bug: open a new issue with "2.0 beta" in the title. Say which version you're on (the settings screen shows it), which plugins the applet uses, and paste the log from the run view.
- A question, or how it went: comment here.
- Read what you paste first. The import report includes the v1 settings of anything it skipped. Take out tokens, webhook addresses and your server's address.

**New since v1:** a Subsonic plugin that reads and writes playlists on a Subsonic-compatible server such as Navidrome, an Apple Music input that reads a shared playlist from its link, and Last.fm similar songs. No plugin has yet been seen working against its real service, so treat each one as experimental. The [live checks](https://github.com/XDGFX/ultrasonics/blob/revival/docs/reference/live-checks.md) list the checks made so far.

**Not in the beta:** YouTube (#43) and Tidal (#44). They are planned for 2.x.

2.0.0 follows once the beta has run for at least two weeks with nothing release-blocking open. `latest` moves to 2.0 that day. To stay on v1, pin `ghcr.io/xdgfx/ultrasonics:1`.

# Live checks

Whether each plugin has been seen working against the real service, on the home-server install
(spec #241). One row per plugin and direction. A plugin is `live-checked` once a real run through
the UI did what its spec says; until then it is `not yet`, and a check that went wrong is `failed`
with a ticket under the plugin's spec. A live check never blocks a merge or a phase.

No host name, address, token or song data goes in this file.

| Plugin | Direction | Date | Commit | Outcome | Notes |
|---|---|---|---|---|---|
| `apple-music` | input | — | — | `not yet` | Built against pages saved on 2026-12-06 (spec #269). No run through the UI yet. |
| `lastfm` | modifier | — | — | `not yet` | Needs a Last.fm key on an account with a Pro subscription, which only Cal can supply. Spec #271: run it twice over one playlist and see the second run answered from the cache, then re-record the fixtures and correct `packages/plugins/lastfm/test/fixtures/README.md`. |
| `subsonic` | input | — | — | `not yet` | Waits on the home server's Navidrome (#242). Spec #256: connect with an API key and with a username and password, then read a playlist. |
| `subsonic` | output | — | — | `not yet` | Waits on the home server's Navidrome (#242). Spec #256: create, append to and update a playlist, and settle the five unverified points in `packages/plugins/subsonic/README.md`. |

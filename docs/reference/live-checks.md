# Live checks

Whether each plugin has been seen working against the real service, on the home-server install
(spec #241). One row per plugin and direction. A plugin is `live-checked` once a real run through
the UI did what its spec says; until then it is `not yet`, and a check that went wrong is `failed`
with a ticket under the plugin's spec. A live check never blocks a merge or a phase.

No host name, address, token or song data goes in this file.

Phase 4's migration test reads a real v1 database (#246), kept on the home server at
`~/ultrasonics-test/v1-database/ultrasonics.db`, with a `README.txt` beside it saying what each applet is for.

**The install** is a checkout of `revival` on the home server, run with the repo's `compose.yaml`
and an untracked `compose.override.yaml` beside it for the port, `/config` and `PUID`/`PGID`. To
update it, in that checkout: `git pull && docker compose up -d --build`.

**Navidrome** 0.65.0 runs beside it, reading only the library
`packages/plugins/subsonic/scripts/navidrome-library.ts` writes. Its admin password and API key
stay on the home server.

| Plugin | Direction | Date | Commit | Outcome | Notes |
|---|---|---|---|---|---|
| `apple-music` | input | — | — | `not yet` | Built against pages saved on 2026-12-06 (spec #269). No run through the UI yet. |
| `custom-file` | output | — | — | `not yet` | Needs a playlist folder mounted into the install, which it doesn't have yet. |
| `deezer` | input | 2026-12-06 | `59dbab8` | `live-checked` | Phase 1's gate check (#243): a 43-song public playlist read in full through the UI, the same on both runs. |
| `lastfm` | input | — | — | `not yet` | Needs a Last.fm key on an account with a Pro subscription, which only Cal can supply. |
| `lastfm` | modifier | — | — | `not yet` | Needs a Last.fm key on an account with a Pro subscription, which only Cal can supply. Spec #271: run it twice over one playlist and see the second run answered from the cache, then re-record the fixtures and correct `packages/plugins/lastfm/test/fixtures/README.md`. |
| `local-music-database` | modifier | — | — | `not yet` | Needs a music folder mounted into the install, which it doesn't have yet. |
| `local-playlists` | input | — | — | `not yet` | Needs a playlist folder mounted into the install, which it doesn't have yet. |
| `local-playlists` | output | — | — | `not yet` | Needs a playlist folder mounted into the install, which it doesn't have yet. |
| `log-tracks` | output | — | — | `not yet` | No service: any applet run through the UI checks it. |
| `playlist-merger` | modifier | — | — | `not yet` | No service: an applet with two inputs run through the UI checks it. |
| `plex` | input | — | — | `not yet` | Waits on Cal connecting the home Plex through the UI (#242). |
| `plex` | output | 2026-12-06 | `59dbab8` | `live-checked` | Phase 1's gate check (#243): the first run created the playlist with the 3 of 43 songs the library holds, and the second appended to it and added nothing. The result reads the same both times, so it can't tell "added none" from "added three". |
| `spotify` | input | — | — | `not yet` | One ticket, done when Spotify allows (#241, decision 8). |
| `spotify` | output | — | — | `not yet` | One ticket, done when Spotify allows (#241, decision 8): the create-and-add check of spec #183, decision 10. |
| `subsonic` | input | — | — | `not yet` | The home server's Navidrome is up (#242). Spec #256: connect with an API key and with a username and password, then read a playlist. |
| `subsonic` | output | — | — | `not yet` | The home server's Navidrome is up (#242). Spec #256: create, append to and update a playlist, and settle the five unverified points in `packages/plugins/subsonic/README.md`. |

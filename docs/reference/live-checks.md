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
| `apple-music` | input | 2026-12-06 | `59dbab8` | `live-checked` | A public editorial playlist read through its shared link: 100 songs, each with title, artists, album and its Apple Music id, and no ISRC, as the spec says. |
| `custom-file` | output | 2026-12-06 | `59dbab8` | `live-checked` | Wrote one file per playlist into a mounted folder, one line per song in the chosen pattern, `{location}` included. |
| `deezer` | input | 2026-12-06 | `59dbab8` | `live-checked` | Read a public playlist by link: 100 songs, each with an ISRC and its Deezer id. Phase 1's gate check (#243) read a 43-song public playlist in full through the UI, the same on both runs. |
| `folder-export` | output | — | — | `not yet` | Spec #344, ticket #346: export two playlists through the local music database into a mounted folder, run again after removing a song and a playlist, copy the result onto a FAT32 stick, and open each `.m3u` from the stick in a desktop player. |
| `itunes-library` | input | — | — | `not yet` | Spec #352, ticket #353: export the library from Music on a Mac, read two playlists (one smart, one with a song twice) through the local music database into the folder export, and compare each folder's order and repeats with Music's. |
| `lastfm` | input | — | — | `not yet` | Needs a Last.fm key on an account with a Pro subscription, which Cal does not have (2026-12-07): Last.fm now asks for Pro before it shows the key form. |
| `lastfm` | modifier | — | — | `not yet` | Needs a Last.fm key on an account with a Pro subscription, which Cal does not have (2026-12-07): Last.fm now asks for Pro before it shows the key form. Spec #271: run it twice over one playlist and see the second run answered from the cache, then re-record the fixtures and correct `packages/plugins/lastfm/test/fixtures/README.md`. |
| `local-music-database` | modifier | 2026-12-06 | `59dbab8` | `live-checked` | Over a folder of generated FLAC files: located every song read from Subsonic, and a second run rescanned none of the 13 unchanged files. |
| `local-playlists` | input | 2026-12-06 | `59dbab8` | `live-checked` | Read `.m3u8` files with subfolders on and a name filter: every song carried its tags and file location. |
| `local-playlists` | output | 2026-12-06 | `59dbab8` | `live-checked` | Wrote an `.m3u8` with `#EXTINF` lines into a mounted folder; a second run that changed nothing took no backup, as the code intends. |
| `log-tracks` | output | 2026-12-06 | `59dbab8` | `live-checked` | Logged each playlist's name and count, then one line per song, in every applet above. |
| `playlist-merger` | modifier | 2026-12-06 | `59dbab8` | `live-checked` | Two same-named playlists of 4 and 5 songs, one shared, became one of 8: the first one's songs in order, then the second's new ones. |
| `plex` | input | 2026-12-06 | `59dbab8` | `live-checked` | **all my playlists** read every audio playlist on the server. **playlists i choose** read back a test playlist the output wrote: 4 songs, each with its Plex id. |
| `plex` | output | 2026-12-06 | `59dbab8` | `live-checked` | Created a test playlist from 5 of the library's own files: 4 matched; the miss's Plex album and artist differ from its file tags, so the matcher rightly refused it. Phase 1's gate check (#243), Deezer → Plex: the first run created the playlist with the 3 of 43 songs the library holds, and the second appended to it and added nothing. The result reads the same both times, so it can't tell "added none" from "added three". |
| `spotify` | input | — | — | `not yet` | One ticket, done when Spotify allows (#241, decision 8). |
| `spotify` | output | — | — | `not yet` | One ticket, done when Spotify allows (#241, decision 8): the create-and-add check of spec #183, decision 10. |
| `subsonic` | input | 2026-12-06 | `59dbab8` | `live-checked` | Connected to Navidrome 0.65.0 with a username and password, then with an API key; read a chosen playlist with each song's Subsonic id, ISRC and MusicBrainz id. |
| `subsonic` | output | 2026-12-06 | `59dbab8` | `live-checked` | Created a playlist (5 of 5 matched), appended again without duplicates, then **update** mirrored a 3-song source in its order. `getScanStatus` counts songs only: 13, beside 10 folders. |
| `tidal` | input | — | — | `not yet` | Needs a Tidal account and an app registered on it. Checked with the output, in one session. Spec #265, decision 17, must settle: whether Tidal's dashboard accepts an `http://127.0.0.1:<port>/services/tidal` redirect URI; whether refresh tokens rotate and how long they live; whether the token answer's `scope` is space-separated; whether an account with no subscription can use the API; the real page size and rate limit. Record each answer in `docs/research/tidal-api.md`, and file a failure as a ticket under #265. |
| `tidal` | output | — | — | `not yet` | Needs a Tidal account and an app registered on it. Checked with the input, in one session. Spec #265, decision 17, must settle: whether a third-party user token is accepted on `GET /tracks?filter[isrc]` (if not, the log says so once and songs are found by search); what `UNLISTED` shows on a profile; how `onDuplicates: "SKIP"` behaves. Sync a Plex, local-files or Spotify playlist to Tidal and see it written in full. Record each answer in `docs/research/tidal-api.md`, and file a failure as a ticket under #265. |
| `webhook-output` | output | — | — | `not yet` | Spec #341: a small listener on the home server receives a run's request, and its signature checks out with the secret entered in the wizard. |
| `youtube` | input | — | — | `not yet` | Needs a Google account and a Google Cloud project of its own. Spec #259, decision 15, leaves these to it: whether Google accepts a Desktop client's code exchange and refresh with no `client_secret`; whether Personal mode works with the YouTube scope; whether category `10` is Music; whether art tracks' descriptions follow the `Provided to YouTube by` format; what `mine=true` lists (saved playlists, a Brand Account's channel); and the reason Google gives for a used-up quota since its granular quotas of June 2026. |
| `youtube` | output | — | — | `not yet` | Needs a Google account and a Google Cloud project of its own. Checked with the input, in one session, after reconnecting for the `youtube` scope. Spec #262, "Further Notes", leaves these to it: whether category `10` keeps a search to music; whether a new playlist accepts adds without a `position`; the playlist size limit; the reason string of an exhausted search bucket; whether a playlist of art tracks appears in YouTube Music as songs. |

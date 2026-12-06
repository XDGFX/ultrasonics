# Subsonic fixtures

**Written from the OpenSubsonic specification's documented shapes, not recorded.** They wait to be
re-recorded from the home server's Navidrome once #242 has stood it up (spec #256, decision 21).
The songs, artists, ISRCs and MusicBrainz ids in them are invented.

Each file names its own endpoint and source:

```json
{ "endpoint": "getPlaylists", "source": "documented", "reference": "https://…", "response": { … } }
```

`source` is `documented` for a shape written from the page `reference` names, and `recorded` for a
server's own answer. `response` is the whole JSON body.

| File | Endpoint | Case |
|---|---|---|
| `getOpenSubsonicExtensions.json` | `getOpenSubsonicExtensions`, no credentials | Navidrome's list, with `apiKeyAuthentication` and `formPost` |
| `ping.json` | `ping` | The fields every OpenSubsonic answer carries: `openSubsonic`, `type`, `serverVersion` |
| `getPlaylists.json` | `getPlaylists` | The user's own playlists, two sharing a name, a smart one (`readonly`) and another user's public one (`readonly`) |
| `getPlaylist.json` | `getPlaylist?id=800000001` | "Morning", holding the first three songs of `search3.json` |
| `search3.json` | `search3?query=""&artistCount=0&albumCount=0&songCount=500&songOffset=0` | A page of songs: with and without an ISRC and a MusicBrainz id, one with two artists |
| `search3-past-the-end.json` | the same, with `songOffset` past the library's end | Navidrome leaves `song` out of an empty result |
| `error-70.json` | `getPlaylist`, for an id the server doesn't hold | A Subsonic error: HTTP 200 with `status: "failed"` |

The fake server in `../fake-subsonic.ts` is seeded from them, then keeps its own state:

- `search3.json`'s songs are its library.
- `getPlaylists.json`'s playlists are its playlists. "Morning" holds `getPlaylist.json`'s songs,
  and the others are empty, since no songs were written down for them.
- `ping.json` gives the fields every `navidrome` answer carries. The `gonic` and `legacy` flavours
  carry their own, written in the fake.
- `error-70.json` gives the shape of every Subsonic error the fake answers. The messages of errors
  10, 40 to 44 and 50 are the API's documented ones, written in the fake.
- `search3-past-the-end.json` is what `search3` answers for a page with no songs.
- `tokenInfo`, `getScanStatus`, `createPlaylist` and `updatePlaylist` have no fixture. Their
  answers are written in the fake from the documented shapes: `tokenInfo` names the user,
  `getScanStatus` counts the library's songs, `createPlaylist` answers with the playlist as
  `getPlaylist` would, and `updatePlaylist` answers with nothing.

The home server's Navidrome reads only the library `../../scripts/navidrome-library.ts` writes:
thirteen FLAC tones with known tags, the six songs of `search3.json` among them. To make it, from
`packages/plugins/subsonic/` with ffmpeg on the PATH, run `bun scripts/navidrome-library.ts <dir>`
and point Navidrome's music folder at `<dir>`. Navidrome 0.65.0 was seen to serve the tags as
written, and `Static` with its `SUBTITLE` as `Static (Live)`, as the fixture has it. One difference
from the fixtures: a two-artist song's `artist` is `Ada Marsh / Tom Vale`, not `Ada Marsh • Tom Vale`.

To re-record, call each endpoint above on the home server's Navidrome with `f=json`, put the body
under `response`, and set `source` to `recorded` with the server's version and the date in
`reference`. A recorded `getPlaylists` must list each playlist's `owner`, and "Morning" must be
changed to whichever playlist `getPlaylist.json` then holds (`morningPlaylistId` in the fake).

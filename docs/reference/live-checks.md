# Live checks

The record of every plugin's live check (spec #241, decision 4): one row per plugin and
direction. A plugin is `live-checked` once a real run through the UI on the home-server install
did what its spec says. A live check never blocks a merge or a phase (decision 5). A `failed`
check is filed as a ticket under that plugin's spec.

Outcomes: `live-checked`, `not yet`, `failed`. The date and commit are those of the check, so a
row that says `not yet` has neither.

| Plugin | Direction | Date | Commit | Outcome | Notes |
|---|---|---|---|---|---|
| `subsonic` | input | | | `not yet` | Waits on the home server's Navidrome (#242). Spec #256: connect with an API key and with a username and password, then read a playlist. |
| `subsonic` | output | | | `not yet` | Waits on the home server's Navidrome (#242). Spec #256: create, append to and update a playlist, and settle the four unverified points in `packages/plugins/subsonic/README.md`. |

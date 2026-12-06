# YouTube fixtures

Written by hand from the resource and error shapes in Google's YouTube Data API v3 reference
(`playlists`, `playlistItems`, `videos`, `channels` and the errors page), read on 2026-12-06. They
are documented, not recorded: none came from a live account.

- `channels-mine.json`: a `channelListResponse` for `channels.list?mine=true`, naming `LL` as the
  Liked videos playlist.
- `playlists-mine.json`: a `playlistListResponse` of the playlists the user owns, which the fake
  pages for `mine=true`.
- `playlists-others.json`: playlists `mine=true` doesn't list, which the fake returns only by `id`:
  another channel's playlist, a YouTube Music album, one whose items answer 403 and one whose
  items answer 404.
- `playlist-items.json`: each playlist's `playlistItem` resources, by playlist id, in position
  order. `DeletedVid1` and `PrivateVid1` are in no other fixture, so `videos.list` doesn't return
  them, as it doesn't a deleted or private video.
- `videos.json`: a `videoListResponse` of every other video. The art tracks' descriptions follow
  YouTube's `Provided to YouTube by` convention, which no page documents. The Daft Punk and Bonobo
  videos are what the output's searches find: an art track and a music video of one song, a live
  version, a cover and a ten-hour loop of another, and an art track and a music video that only
  their kind tells apart.
- `errors.json`: Google's error bodies, `{ error: { code, errors: [{ reason }] } }`, by reason.

The fake makes one more playlist from the same shapes: 120 generated art tracks, for paging. It
answers `search.list` from its own videos: those whose title and channel hold every word of `q`,
in catalogue order. It also takes the output's writes (`playlists.insert`, `playlistItems.insert` and `.delete`), answering
from the `playlist` and `playlistItem` shapes, and counts the day's searches and units at Google's
costs so a test can run either out of quota.

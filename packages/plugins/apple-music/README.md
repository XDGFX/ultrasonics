# Apple Music

Reads shared Apple Music playlists from their links. You don't need an Apple Account, and there's
nothing to connect.

## Input

Paste the links of the playlists to read, separated by commas. To get a link, open the playlist in
Apple Music and choose **Share**, then **Copy Link**. A link looks like
`https://music.apple.com/au/playlist/road-trip/pl.u-AbCdEf123`.

Only `music.apple.com` playlist links work, with the two-letter country left in. These are refused:

- album and song links;
- a link to a playlist in your own library, which only you can open. Share the playlist and paste
  the shared link instead (it contains `pl.u-`);
- anything else, such as a bare ID or an `itunes.apple.com` link.

Playlists are read in the order you list them. These are skipped, with a warning in the log:

- a playlist that's no longer at its link, because it was deleted, is no longer shared, or isn't
  offered in that country;
- an empty playlist;
- songs with no title.

## Limits

- **The first 300 songs.** A playlist's public page lists at most 300 songs, so a longer playlist
  is cut off there. The log warns when this happens.
- **No ISRCs.** The page doesn't give them, so outputs match these songs by title, artists, album
  and length alone. Expect more unmatched songs than from a service that gives ISRCs.
- **Shared playlists only.** Your library, your other playlists and your listening can't be read,
  and nothing can be written to Apple Music.
- **Apple can change its page.** If it does, runs fail until the plugin is updated.
- **Apple's website terms** don't allow its pages to be read automatically. The plugin reads one
  page per playlist per run, one at a time, but Apple could still block your server's address, or, with the app, your home connection's.

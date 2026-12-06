# Apple Music

Reads shared Apple Music playlists by link, from the public page anyone with the link can open. No
Apple Account is used, and there is nothing to connect.

## Input

Paste the links of the playlists to read, separated by commas. In Apple Music, open the playlist,
choose **Share**, then **Copy Link**. A link looks like
`https://music.apple.com/au/playlist/road-trip/pl.u-AbCdEf123`.

- **Which links.** Only `music.apple.com` playlist links, with the two-letter country in them. The
  country decides which catalogue the page shows, so the plugin keeps the one in your link.
- **Refused, with a reason:** an album or song link; a link to a playlist in your own library,
  which only you can open (share it and paste the shared link, which contains `pl.u-`); and
  anything else, such as a bare ID or an `itunes.apple.com` link.
- **Order.** Playlists are read one at a time, in the order you list them, and a playlist listed
  twice is read once.
- **Each playlist** keeps its name, description and Apple Music ID. Each song carries its title,
  artists, album, length, whether it is explicit, and its Apple Music ID, where the page gives
  them.
- **Skipped, with a warning:** a playlist Apple Music no longer shows at that link, because it was
  deleted, is no longer shared, or isn't offered in that country; an empty playlist; and songs
  with no title, counted in the log.

## Limits

- **The first 300 songs.** A playlist's public page lists at most 300 songs, so a longer playlist
  is cut off there, and the log says so.
- **No ISRCs.** The page doesn't give them, so an output matches these songs by title, artists,
  album and length alone. Expect more unmatched songs than from a service that gives ISRCs.
- **Shared playlists only.** Your library, your other playlists and your listening can't be read,
  and nothing can be written to Apple Music.
- **A change to Apple's page** can stop the plugin reading it at all. The run then fails, naming
  what it couldn't find, until the plugin is updated.
- **Apple's website terms** don't allow its pages to be read automatically. The plugin reads one
  page per playlist per run and never several at once, and no Apple Account is involved; the risk
  is that Apple blocks the address your install reads from.

# Deezer

Reads public Deezer playlists from their links. There's nothing to connect: you don't need a Deezer
account, an app or a key.

## Input

Paste the links of the playlists to read, separated by commas. Each is a `deezer.com` playlist
address, such as `https://www.deezer.com/en/playlist/1234567890`, or just its number.

Deezer's short share links, such as `link.deezer.com/…`, aren't accepted. Open one in your browser
and copy the full `deezer.com/…/playlist/…` address it goes to.

Playlists are read in the order you list them. Each song carries its title, artist, album, length,
ISRC and Deezer ID, where Deezer gives them. These are skipped:

- a private or deleted playlist, with a warning in the log naming it;
- a track with no title.

## Limits

- **Public playlists only.** Reading private playlists, your favourites or your library needs a
  Deezer developer app, and Deezer no longer registers new ones.
- **No output.** Writing to Deezer needs the same kind of app.
- **Deezer's rate limit.** When Deezer says too many requests have been made, the input waits and
  tries again. If that keeps happening, the run fails. Running it again later usually works.

## Coming from v1

v1's Deezer plugin used an app that belonged to v1's sign-in service, which has shut down, and
Deezer no longer registers new apps. So applets that used v1's Deezer input or output aren't
imported, and the import report says why. To keep reading a public Deezer playlist, build a new
applet with this input and paste the playlist's link.

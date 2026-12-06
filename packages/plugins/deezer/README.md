# Deezer

Reads public Deezer playlists, by link. There is nothing to connect: you don't need a Deezer
account, an app or a key.

## Input

Paste the links of the playlists to read, separated by commas. Each is a `deezer.com` playlist
address, such as `https://www.deezer.com/en/playlist/1234567890`, or just its number.

- **Deezer's short share links**, such as `link.deezer.com/…`, aren't accepted. Open one in your
  browser and copy the full `deezer.com/…/playlist/…` address it goes to.
- **Order.** Playlists are read in the order you list them, and a playlist listed twice is read
  once.
- **Each playlist** keeps its Deezer title, description and ID, so an output can tell it apart from
  another of the same name. Each song carries its title, artist, album, length, ISRC and Deezer ID,
  where Deezer gives them.
- **Skipped:** a playlist Deezer won't show, because it is private or was deleted, with a warning
  in the log naming it; and a track with no title, counted in the log.

## Limits

- **Public playlists only.** Reading private playlists, your favourites or your library needs a
  Deezer developer app, and Deezer no longer registers new ones.
- **Reading only.** Writing to Deezer needs the same kind of app, so there is no Deezer output.
- **Deezer's quota.** When Deezer says too many requests have been made, the input waits five
  seconds and tries again, up to three times a request and a minute in all per run. Past that the
  run fails; running it again later usually works.

## Coming from v1

v1's Deezer plugin used an app that belonged to v1's sign-in service, which has shut down, and
Deezer has stopped registering new apps. So an applet that used v1's Deezer input or output is not
imported, and the import report says why. To keep reading a public Deezer playlist, build a new
applet with this input and paste the playlist's link.

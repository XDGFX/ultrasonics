# Deezer

This plugin reads public Deezer playlists by their link. There's nothing to connect, and you don't
need a Deezer account, an app or a key.

## Input

Paste the links of the playlists to read, separated by commas. Each one is a `deezer.com` playlist
address, such as `https://www.deezer.com/en/playlist/1234567890`, or just its number.

Deezer's short share links, such as `link.deezer.com/…`, aren't accepted. Open one in your browser
and copy the full `deezer.com/…/playlist/…` address it takes you to.

Playlists are read in the order you list them, and a playlist listed twice is only read once. Each
playlist keeps its Deezer title, description and ID, so an output can tell it apart from another
playlist with the same name. Each song carries its title, artist, album, length, ISRC and Deezer
ID, where Deezer gives them.

If Deezer won't show a playlist because it's private or was deleted, the playlist is skipped and a
warning in the log names it. A track with no title is skipped too, and counted in the log.

## Limits

Only public playlists can be read. Reading private playlists, your favourites or your library needs
a Deezer developer app, and Deezer no longer registers new ones. Writing to Deezer needs the same
kind of app, so the plugin only reads and there's no Deezer output.

When Deezer says too many requests have been made, the input waits five seconds and tries again, up
to three times for a request and a minute in all per run. Past that the run fails, though running
it again later usually works.

## Coming from v1

v1's Deezer plugin used an app that belonged to v1's sign-in service, which has shut down, and
Deezer has stopped registering new apps. So an applet that used v1's Deezer input or output isn't
imported (the import report explains why). To keep reading a public Deezer playlist, build a new
applet with this input and paste the playlist's link.

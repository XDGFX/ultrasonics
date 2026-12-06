# Playlist merger

Combines playlists that share a name into one. Use it when two inputs read the same playlist from
different services, so the output receives it once, with every song.

## Modifier

Playlists whose names match, ignoring case and spaces at either end, become one playlist:

- It takes the first playlist's place and name, and its songs in their order.
- Each later playlist adds only the songs the earlier ones don't hold. The same song from two
  services counts as one: it is recognised by a shared ISRC or ID, or else by its title, artists,
  album and length.
- A song that appears twice in one playlist keeps both entries. Only repeats across playlists are
  dropped.
- The merged playlist keeps the playlists' IDs on each service. Where two hold different IDs on
  one service, the first is kept and the log warns. It keeps the first description it finds.

A playlist with no namesake passes through unchanged. The run's log says, for each merged playlist,
how many playlists went in and how many songs were dropped as duplicates.

## Coming from v1

An applet that used v1's `playlist merger` is imported. Its fuzzy ratio settings are dropped: v2
has no match thresholds, and decides which songs are the same with its own matcher. The import
report says so once.

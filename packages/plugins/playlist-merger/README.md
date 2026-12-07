# Playlist merger

Combines playlists that share a name into one. Use it when two inputs read the same playlist from
different services, so the output gets it once, with every song.

## Modifier

Playlists with the same name, ignoring case and spaces at either end, become one playlist:

- It keeps the first playlist's place, name and songs, in their order.
- Each later playlist adds only the songs the earlier ones don't have. The same song from two
  services counts once: it's recognised by a shared ISRC or ID, or else by its title, artists,
  album and length.
- A song that appears twice in one playlist keeps both entries.
- The merged playlist keeps the playlists' IDs on each service, and the first description it finds.
  If two playlists have different IDs on one service, the first is kept and the log warns.

A playlist with no namesake passes through unchanged.

## Coming from v1

Applets that used v1's `playlist merger` are imported. Their fuzzy ratio settings are dropped: v2
has no match thresholds, and decides which songs are the same with its own matcher.

# Local playlists

This plugin reads and writes playlists as `.m3u` and `.m3u8` files in a folder, the kind most music
players and servers can open. Each file lists paths to your own music files.

Both folders are paths inside the container. Mount your playlists and your music, then give their
container paths, such as `/playlists` and `/music`, as [the install page](/install) shows.

## Input

The input reads every `.m3u` and `.m3u8` file in the playlists folder, and in the folders inside it
when **include subfolders** is on. Hidden files and folders are skipped. **Only these playlists**
picks files by name, without the extension, using [the name filter](/plugins/#name-filter), and the
log warns when it matches nothing.

Each file becomes a playlist named after the file. Lines starting with `#` are skipped, and a file
that isn't UTF-8 is read as Windows-1252 when it's an `.m3u`. Each song is read from its music
file's tags (title, artists, album, length and so on), and if there's no title tag the song is
named after the file. A path relative to the playlist file is followed from the playlist's folder.

Web addresses, and paths to files that aren't there, are skipped. The log counts both for each
playlist. If none of a playlist's files were found, the log suggests checking the path
mapping below.

## Output

The output writes each playlist it receives to a file in the playlists folder, replacing what the
file held.

It picks an existing `.m3u` with the playlist's name, or failing that an existing `.m3u8`, or
failing that a new `.m3u8`. A name that differs only in case still counts as the same file.
Characters a file name can't hold are removed from the name first.

It writes one entry per song that has a music file, with the song's length, artists and title. A
song with no file is left out and counted as unmatched. Put the
[local music database](/plugins/local-music-database) before this output to find the files for
songs read from a service.

Before a file is replaced, a copy is kept in the plugin's data in the config directory, in one
folder per run and applet. **Backups to keep** sets how many runs' copies are kept. A run that
changes nothing takes no backup.

## Limits

- An empty playlist is skipped, and so is one with no song that has a file, or one whose name
  leaves nothing a file name can hold.
- If two playlists in one run would go to the same file, the second is skipped.
- When two existing files both fit a playlist, such as `Mix.m3u` and `mix.m3u` on a system where
  case counts, neither is written, so you can choose which to keep.
- A read-only playlist file isn't replaced, and that playlist fails.
- The output writes only to the top level of its folder.

## Paths your player sees

If your player sees your music at a different path from ultrasonics, such as `D:/Music` on a
Windows computer against `/music` in the container, set both folders in this plugin's settings:

- **music folder in your playlists** is where your playlists say the music is, as your player wrote
  it.
- **music folder for ultrasonics** is the same folder as the container sees it.

The input then reads `D:/Music/Album/Song.flac` as `/music/Album/Song.flac`, and the output writes
it back as `D:/Music/Album/Song.flac`, with the separators your player uses. Fill in both or
neither. A path outside the folder is left as it is.

## Coming from v1

An applet that used v1's `local playlists` is imported with its folder and, for an input, whether it
reads subfolders. Its backup retention becomes **backups to keep**.

v1's filter was a regular expression. Where it can be written as a name filter it's converted, and
where it can't, it's kept as written and listed in the import report for you to edit.

v1's two path prefixes become the two music folders, and the import report reminds you that they're
paths inside v1's container. If v1 had only one of them filled in, neither is imported.

If an output used to search subfolders for existing playlists, it now writes only to the top level
of its folder. The import report points this out.

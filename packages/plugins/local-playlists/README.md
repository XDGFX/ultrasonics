# Local playlists

Reads and writes playlists as `.m3u` and `.m3u8` files in a folder, the kind most music players
and servers can open. Each file lists paths to your own music files.

Both folders are paths inside the container. Mount your playlists and your music, then give their
container paths, such as `/playlists` and `/music`, as [the install page](/install) shows.

## Input

The input reads every `.m3u` and `.m3u8` file in the playlists folder, and in the folders inside it
when **include subfolders** is on. Hidden files and folders are skipped.

- **Only these playlists** picks files by name, without the extension, using
  [the name filter](/plugins/#name-filter). The log warns when it matches nothing.
- **Each file** becomes a playlist named after the file. Lines starting with `#` are skipped. A
  file that isn't UTF-8 is read as Windows-1252 when it is an `.m3u`.
- **Each song** is read from its music file's tags: title, artists, album, length and so on. A
  file with no title tag is named after the file. A path relative to the playlist file is followed
  from the playlist's folder.
- **Skipped:** web addresses, and paths to files that aren't there. The log names how many of each
  a playlist skipped. If none of a playlist's files were found, the log suggests checking the path
  mapping below.

## Output

The output writes each playlist it receives to a file in the playlists folder, replacing what the
file held.

- **Which file.** An existing `.m3u` with the playlist's name, else an existing `.m3u8`, else a new
  `.m3u8`. A name that differs only in case still counts as the same file. Characters a file name
  can't hold are removed from the name first.
- **What it writes.** One entry per song that has a music file, with its length, artists and
  title. A song with no file is left out and counted as unmatched. Put the
  [local music database](/plugins/local-music-database) before this output to find the files for
  songs read from a service.
- **Backups.** Before a file is replaced, a copy is kept in the plugin's data in the config
  directory, one folder per run and applet. **Backups to keep** sets how many runs' copies are
  kept. A run that changes nothing takes no backup.

## Limits

- An empty playlist, one with no song that has a file, and one whose name leaves nothing a file
  name can hold are skipped.
- Two playlists in one run that would go to the same file: the second is skipped.
- When two existing files both fit a playlist, such as `Mix.m3u` and `mix.m3u` on a system where
  case counts, neither is written, so you can choose which to keep.
- A read-only playlist file isn't replaced, and that playlist fails.
- The output writes only to the top level of its folder.

## Paths your player sees

If your player sees your music at another path than ultrasonics does, such as `D:/Music` on a
Windows computer against `/music` in the container, set both folders in this plugin's settings:

- **music folder in your playlists** is where your playlists say the music is, as your player wrote
  it;
- **music folder for ultrasonics** is the same folder as the container sees it.

The input then reads `D:/Music/Album/Song.flac` as `/music/Album/Song.flac`, and the output writes
it back as `D:/Music/Album/Song.flac`, with the separators your player uses. Fill in both or
neither. A path outside the folder is left as it is.

## Coming from v1

An applet that used v1's `local playlists` is imported with its folder and, for an input, whether it
reads subfolders. Its backup retention becomes **backups to keep**.

- **v1's filter** was a regular expression. Where it can be written as a name filter it is
  converted; where it can't, it is kept as written and listed in the import report for you to edit.
- **v1's two path prefixes** become the two music folders. The import report reminds you that
  they are paths inside v1's container. If v1 had only one of them filled in, neither is imported.
- **An output that searched subfolders** for existing playlists now writes only to the top level of
  its folder, and the report says so.

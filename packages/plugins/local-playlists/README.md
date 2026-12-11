# Local playlists

Reads and writes playlists as `.m3u` and `.m3u8` files in a folder, the kind most music players
and servers can open. Each file lists paths to your own music files.

In the app, give each folder's full path on your computer. With Docker, mount your playlists and
your music, then give their container paths, such as `/playlists` and `/music`, as
[the install page](/install) shows.

## Input

The input reads every `.m3u` and `.m3u8` file in the **playlists folder**, and in the folders
inside it when **include subfolders** is on. Hidden files and folders are skipped.

- **only these playlists** picks files by name, without the extension, using
  [the name filter](/plugins/#name-filter). The log warns when it matches nothing.
- Each file becomes a playlist named after the file.
- Each song is read from its music file's tags. A file with no title tag is named after the file.
- Web addresses and paths to missing files are skipped. If none of a playlist's files are found,
  check [the paths your player sees](#paths-your-player-sees).

## Output

The output writes each playlist it receives to a file in the **playlists folder**, replacing what
the file held.

- **Which file.** An existing `.m3u` with the playlist's name, else an existing `.m3u8`, else a new
  `.m3u8`. Case doesn't matter. Characters a file name can't hold are removed from the name.
- **What it writes.** One entry per song that has a music file. A song with no file is left out and
  counted as unmatched. Put the [local music database](/plugins/local-music-database) before this
  output to find the files for songs read from a service.
- **Backups.** Before a file is replaced, a copy is kept in the config directory.
  **backups to keep** sets how many runs' copies are kept.

## Limits

- These playlists are skipped:
  - an empty playlist, or one with no song that has a file;
  - one whose name leaves nothing a file name can hold;
  - the second of two playlists in one run that would go to the same file.
- A file named exactly as the playlist is always the one written. When two existing files fit a
  playlist and neither is named exactly as it, such as `Mix.m3u` and `mix.m3u` for `MIX`, neither
  is written, so you can choose which to keep.
- A read-only playlist file isn't replaced, and that playlist fails.
- The output writes only to the top level of its folder.

## Paths your player sees

When the app runs on the same computer as your player, the paths usually match and you can leave
this alone. If your player sees your music at a different path from ultrasonics, such as
`D:\Music` on a Windows computer against `/music` in the container, set both folders in this
plugin's settings:

- **music folder in your playlists**: where your playlists say the music is, as your player wrote
  it;
- **music folder for ultrasonics**: the same folder, by its full path on the computer running ultrasonics, or inside the container in Docker.

The input then reads `D:\Music\Album\Song.flac` as `/music/Album/Song.flac`, and the output writes
it back as `D:\Music\Album\Song.flac`. The output uses whichever separator you write the folder
with, so `D:/Music` gives `D:/Music/Album/Song.flac`. Fill in both or neither. A path outside the
folder is left as it is.

## Coming from v1

An applet that used v1's `local playlists` is imported with its folder and, for an input, whether it
reads subfolders. Its backup retention becomes **backups to keep**.

- **v1's filter** was a regular expression. It's converted to a name filter where possible.
  Otherwise it's kept as written and listed in the import report for you to edit.
- **v1's two path prefixes** become the two music folders. They're paths inside v1's container, and
  the import report reminds you of this. If only one was filled in, neither is imported. In the
  app, change the **playlists folder** and **music folder for ultrasonics** to full paths on your
  computer.
- **An output that searched subfolders** for existing playlists now writes only to the top level of
  its folder. The report says so.

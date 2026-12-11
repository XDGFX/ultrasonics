# Folder export

Copies each playlist's music files into a folder of its own, with a playlist file beside them, so
you can copy the folders onto a USB stick or an SD card for a car stereo or a portable player.

## Output

In the app, give the full path on your computer of the folder to export into as the **export
folder**. With Docker, mount it once, when you install ultrasonics, as [the install page](/install)
shows for `/music`: for example `- /path/to/export:/export`. Then give its container path, such as
`/export`, as the **export folder**. Either way, it must already exist.

Each run, every playlist the output receives becomes a folder of the playlist's name in the export
folder, holding:

- the playlist's music files, copied from your music folder and numbered in the playlist's order,
  such as `001 First Artist - Example Song.mp3`. A player that ignores playlist files still plays
  them in order;
- a playlist file, `<playlist>.m3u`, that lists them by file name, so it works wherever the folder
  is copied;
- a hidden file, `.ultrasonics-folder-export.json`, recording the files the output put there.

A song's file is the one its location names. Songs read from your own playlist files have one; for
songs read from a service, put the [local music database](/plugins/local-music-database) before
this output, and it finds each song's file in your music folder. A song with no file is left out
and counted as unmatched.

To make a stick, copy the playlist folders onto it.

A second run brings the export up to date with the applet:

- it copies only songs that are new, or whose file changed;
- it renames the files of songs that moved within the playlist, without copying them again;
- it removes the files of songs that left the playlist;
- it removes the folder of a playlist the applet stops sending. If you put files of your own in
  that folder, they and the folder stay, and the run says so;
- it renames the folder of a renamed playlist, keeping its files, when the playlist's ID in its
  service is unchanged.

A playlist skipped in a run keeps its folder as it was. A run that receives no playlists at all
removes nothing, so a broken input never empties the export.

It never touches a file it didn't put there, so your own files in the same folders are safe.

Before copying anything, the output checks the export folder has room for what the run copies,
counting the space freed by removing the folders of playlists the applet stopped sending, but not
by removing songs that left a playlist. If it hasn't, it copies nothing: each playlist that needs a copy
fails, saying how much space the run needs, and the rest are still brought up to date. The run's
last line gives how many playlists and songs the export folder holds, and their size.

## Limits

- Files are copied as they are, with no conversion. A player that can't play a format skips those
  songs: many car stereos can't play FLAC.
- A song in several playlists is copied into each playlist's folder.
- These playlists are skipped:
  - an empty playlist, or one where no song has a file;
  - one whose name leaves nothing a folder name can hold;
  - the second of two playlists in one run that would share a folder, such as names that differ
    only in case, or only in characters a folder name can't hold;
  - one whose folder is already in the export folder but wasn't made by this output, such as a
    folder you made or one another applet exports to.
- Folder and file names are shortened, so they fit a car's display, and characters a USB stick
  can't hold, such as `/`, `:` and `?`, are removed, as are most emoji.
- If the export folder still runs out of space while copying a playlist, that playlist fails and its
  playlist file keeps the songs it had. Later playlists that need a copy fail too.
- If the export folder is missing, nothing is written and the run fails.

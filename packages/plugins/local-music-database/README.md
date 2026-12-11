# Local music database

Finds the file in your own music folder for each song passing through an applet. Put it before the
[local playlists](/plugins/local-playlists) output, so that a playlist read from a service can be
written as a playlist file that points at your files.

## Modifier

Set **music folder** once, in this plugin's settings. It serves every applet. In the app, give the
folder's full path on your computer. With Docker, mount your music and give its container path,
such as `/music`, as [the install page](/install) shows. The **check** button says whether ultrasonics can see and list
it.

Each run, the modifier brings its index of your music folder up to date, then looks for a file for
every song that doesn't have one yet:

- The first run reads the tags of every audio file in the folder and its subfolders, which can take
  a while for a large library. Later runs read only new and changed files. Hidden files and
  folders are skipped.
- Audio files are those ending in `.aac`, `.aif`, `.aiff`, `.ape`, `.dsf`, `.flac`, `.m4a`,
  `.mp3`, `.mp4`, `.mpc`, `.oga`, `.ogg`, `.opus`, `.wav`, `.wma` or `.wv`. Anything else is
  ignored.
- A song matches a file by a shared ISRC or MusicBrainz ID first, or else by its title, artists,
  album and length, compared with the file's tags. Well-tagged files match best.
- Only the songs' file locations change. A song with no matching file passes through without one.

## Limits

- If the folder holds no music files but the index does, the run fails and the index is kept.
  This usually means the folder isn't mounted, or, in the app, that its drive isn't connected or
  the folder has moved.
- The index is kept in the config directory. Deleting it is safe: the next run rebuilds it.
- A damaged index is kept as `library.db.damaged` beside the new one, replacing any older damaged
  copy, and the index is rebuilt.

## Coming from v1

v1's music folder setting is imported. It's the path inside v1's container, so if v2's container
mounts your music somewhere else, change it in this plugin's settings. In the app, change it to the
folder's full path on your computer. The import report reminds you. v1's fuzzy ratio is dropped, since v2 has no match thresholds.

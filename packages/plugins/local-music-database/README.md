# Local music database

This plugin finds the file in your own music folder for each song passing through an applet. Put it
before the [local playlists](/plugins/local-playlists) output, so that a playlist read from a
service can be written as a playlist file that points at your files.

## Modifier

You set **the music folder** once, in this plugin's settings, and it serves every applet. It's a path
inside the container: mount your music and give its container path, such as `/music`, as
[the install page](/install) shows. The **check** button beside the settings tells you whether
ultrasonics can see and list it.

On each run, the modifier first brings its index of your music folder up to date, then looks up
every song that doesn't have a file yet.

The first run reads the tags of every audio file in the folder and its subfolders. That can take a
while for a large library, and the log reports its progress as it goes. Later runs only read files
that are new or have changed size or date, and forget files that have gone. Hidden files and
folders are skipped, and a folder that can't be read is passed over.

Audio files are those ending in `.aac`, `.aif`, `.aiff`, `.ape`, `.dsf`, `.flac`, `.m4a`, `.mp3`,
`.mp4`, `.mpc`, `.oga`, `.ogg`, `.opus`, `.wav`, `.wma` or `.wv`. Anything else in the folder is
ignored.

A song is matched to a file by a shared ISRC or MusicBrainz ID first, and otherwise by its title,
artists, album and length, compared with the file's tags. Well-tagged files match best.

The only thing the modifier changes is each song's file location. A song that already has one
keeps it, and a song with no matching file passes through without one. For each playlist, the log
says how many songs were located.

## Limits

If the folder holds no music files but the index does, the run fails and the index is kept. That's
usually a folder that isn't mounted, and failing stops one bad run from emptying the index.

The index lives in the plugin's own data in the config directory. It's safe to delete, since the
next run rebuilds it.

## Coming from v1

v1's music folder setting is imported, and the import report reminds you that it's the path inside
v1's container. If v2's container mounts your music somewhere else, change it in this plugin's
settings. v1's fuzzy ratio is dropped, since v2 has no match thresholds.

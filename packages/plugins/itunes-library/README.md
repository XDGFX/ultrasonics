# iTunes library

Reads your playlists from a library you export from Music or iTunes, each in its own order, so you
can take them with you when you leave Apple: onto an Android phone, a USB stick or another player.

## Input

First export your library as an XML file:

- **Music on a Mac:** choose **File > Library > Export Library…** and save the file. To send one
  playlist instead, select it, choose **File > Library > Export Playlist…**, and choose **XML** in
  the **Format** menu.
- **iTunes on Windows:** the same two items are under **File > Library**. iTunes can also keep a
  copy of the library up to date by itself: choose **Edit > Preferences**, click **Advanced**, and
  turn on **Share iTunes Library XML with other applications**. It keeps an `.xml` file beside the
  library in your iTunes folder, so each run reads your current playlists without another export.
  Export with iTunes, not the newer Apple Music app for Windows.

In the app, give the file's full path on your computer as the **library file**. With Docker, put
the file in a folder ultrasonics mounts, as [the install page](/install) shows for `/music`: for
example `- /path/to/itunes:/itunes`. Then give the file's container path, such as
`/itunes/Library.xml`, as the **library file**. The file must be readable by the user ultrasonics
runs as, which `PUID` and `PGID` set.

Each run reads your own playlists, in the order Music lists them, smart playlists included, as they
stood when you exported. Each playlist's songs come in its own order, with any song it holds twice
kept twice, and with the title, artist, album, year and length Music has for them. To read only some
playlists, list them in **only these playlists**: it takes the same
[name filter](/plugins/#name-filter) as the other inputs.

Left out, without a word in the log:

- the library itself, and Music's own lists, such as Music, Movies, Podcasts, Purchased and Genius;
- folders: the playlists inside a folder are read on their own;
- hidden playlists.

A song whose music file ultrasonics can see carries its file, so an output can write it straight
away. A song with no file it can see is still read: a song streamed from Apple Music, one stored in
iCloud but never downloaded, or one you haven't copied over. The run's log says how many songs in
each playlist have no file. Put the [local music database](/plugins/local-music-database) after this
input, and it finds those songs in your music folder by their tags.

Web radio stations and streams in a playlist are skipped, and the log counts them.

## Music on another machine

The library names each song's file as the Mac or PC that made it saw it. With the app on that same
Mac or PC, ultrasonics sees the same paths, so leave both music folders blank. When ultrasonics sees
your music somewhere else, such as in a Docker container, give the two music folders in this plugin's settings, and it rewrites each
path from one to the other:

- **music folder in your playlists:** the music folder as the library names it;
- **music folder for ultrasonics:** the same folder, by its full path on the computer running ultrasonics, or inside the container in Docker, such as `/music`.

For Music on a Mac, the first is usually `/Users/<you>/Music/Music/Media.localized/Music`. For iTunes
on Windows, it is usually `C:/Users/<you>/Music/iTunes/iTunes Media/Music`. A folder on a network
share is written as `\\server\share\Music`.

Fill in both or neither. If every song in a playlist comes out with no file, the log says where the
library says your music was, so you can check the first folder against it.

## Moving playlists to a phone

1. Copy your music folder to the machine ultrasonics runs on. With Docker, mount it as `/music`.
2. Export your library and give its path, as under [Input](#input).
3. Make an applet that takes this input, then the
   [local music database](/plugins/local-music-database), so every song finds its file.
4. Add an output:
   - the [folder export](/plugins/folder-export) makes a folder per playlist, holding its songs in
     order and a playlist file. Copy the folders onto the phone;
   - or [local playlists](/plugins/local-playlists) writes a playlist file per playlist. Set its
     music folders to your phone's music folder and `/music`, then copy the playlist files and your
     music folder onto the phone.

After you change your playlists in Music, export the library again and run the applet.

## Limits

- The file is a snapshot. Changes you make in Music reach ultrasonics only when you export again,
  unless iTunes on Windows keeps the file up to date.
- Smart playlists hold the songs they held when you exported.
- The library has no ISRCs, so songs are matched by their title, artist and album.
- Songs streamed from Apple Music have no file, so they need a copy in your music folder.
- Playlists that share a name are all read, with a warning in the log. An output that writes by
  name may keep only one of them: rename one in Music to keep both.
- A playlist goes by its own name. The folder it sits in isn't part of it.

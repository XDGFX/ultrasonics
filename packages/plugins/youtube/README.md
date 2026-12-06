# YouTube

Reads playlists and your Liked videos from your YouTube account, and writes playlists to it,
including playlists you made in YouTube Music: YouTube Music playlists are YouTube playlists.

ultrasonics reaches YouTube only through Google's official YouTube Data API, with a Google Cloud
project of your own. Nobody else holds a key to your account.

## Connecting

### Create your Google client

1. Open the [Google Cloud console](https://console.cloud.google.com/) and create a project. Set its
   audience to **Personal**: only the Google account that owns the project can connect, and its
   connection doesn't expire. If Personal isn't offered, **External** in **Testing** works too, but
   Google ends the connection every seven days.
2. In the project, enable **YouTube Data API v3**.
3. Create an OAuth client of type **Desktop app**. Copy its client ID and its client secret. Google
   shows the secret once, when you create the client; if you lose it, add a new secret on the
   client's page.
4. In ultrasonics, open **settings** and choose `youtube` under **services:**. Paste the client ID
   and secret into the wizard and save. The secret is stored encrypted.

There is no redirect URI to add: a Desktop app client needs none.

By connecting you agree to [YouTube's Terms of Service](https://www.youtube.com/t/terms). Google's
privacy policy is at [policies.google.com/privacy](https://policies.google.com/privacy).

### Connect

Press **connect** in the wizard, sign in to Google if asked, and allow ultrasonics to manage your
YouTube account. The output needs that to change your playlists; ultrasonics asks for nothing
beyond YouTube.

Google returns you to `127.0.0.1` on the machine you're using. If you opened ultrasonics at
`http://127.0.0.1`, you land back in the wizard, connected. From any other address, such as
`http://192.168.1.50:5000` or an HTTPS address, the page Google sends you to won't load: that's
expected. Copy the address from the browser's address bar, paste it into the wizard's box, **paste
the address you landed on:**, and press **finish connecting**.

If Google says it doesn't recognise the client, choose **use a different app** and enter the client
ID and secret again.

### When it asks you to reconnect

A run fails with a reconnect action when Google ends the connection: every seven days for a project
in Testing, after six months unused, or when you remove ultrasonics' access from your Google
account. **test** also tells you when the API isn't enabled in your project, or when your Google
account has no YouTube channel yet.

If you connected before ultrasonics could write to YouTube, you were asked only to read, and runs
ask you once to connect again so you can allow it to change your playlists.

## Input

Choose what to read under **source**:

- **all my playlists**: every playlist you own. **leave out** skips playlists by name, using
  [the name filter](/plugins/#name-filter). A playlist you saved from another channel isn't
  included: paste its link under **playlists i choose**.
- **playlists i choose**: only the playlists you paste, in the order you paste them. Any YouTube or
  YouTube Music link with `list=` in it works, as does the ID on its own. A playlist listed twice
  is read once.
- **liked videos**: your Liked videos as one playlist, with the **playlist name** you give, newest
  first by when you liked them. YouTube Music's Liked music isn't available to the API.

Each playlist keeps its name, description and YouTube ID, and its videos stay in YouTube's order.

YouTube knows a video's title, its channel and its length, not its artist or album, so ultrasonics
works them out:

- **A YouTube Music song**, on a channel called `<Artist> - Topic`, carries its title, its artists,
  its length, and its album and release date when the video's description gives them.
- **Any other video** is read from its title. Decorations such as `(Official Video)` or `[HD]` are
  removed, and a title such as `Artist - Song` gives the artist and the song. `Song - Artist` on the
  artist's own channel is read the right way round. With no dash, the channel is the artist, without
  a trailing `VEVO`. Anything else in brackets, such as `(Live at Wembley)` or `(feat. Someone)`,
  stays in the title. These carry no length, since a video often runs longer than its song.

**videos** chooses what is read. **music**, the default, keeps YouTube Music songs and videos YouTube
files under Music, and leaves out the rest, such as tutorials and trailers. **all** keeps every
video.

**Skipped, with a warning:** a playlist you choose that YouTube won't return or can't read, named
in the log; and, within a playlist, deleted and private videos, videos that aren't music, and
videos left with no title, summed up once per playlist.

## Output

The output writes each playlist it receives to a playlist on your YouTube account.

**Which YouTube playlist.** Only playlists you own are ever written to, never Liked videos. For
each source playlist, the first of these that exists:

1. its own YouTube playlist, when it was read from YouTube: it is written back to itself, whatever
   it is called now;
2. the YouTube playlist this applet wrote it to before, so renaming either one keeps writing to the
   same playlist;
3. your playlist with exactly its name, spaces at either end aside. Two or more with that name and
   the playlist is skipped, since the output can't tell which is meant;
4. a new playlist with its name and description, private, unlisted or public as **new playlists**
   says. Private is the default, and YouTube limits how many public playlists a channel can create
   in a day.

Two source playlists with the same name, neither written before, get one YouTube playlist each,
and the log warns that two playlists now share the name.

**Existing playlists:**

- **append**, the default, adds the videos the playlist doesn't already hold, at the end, in the
  source's order.
- **update** also removes the videos the source doesn't have, once no song of the playlist is
  waiting for quota. It doesn't reorder the playlist: moving a video costs as much quota as adding
  one.

A playlist's description and visibility are set only when the output creates it.

**Which songs.** A song read from YouTube is written as the same video. Any other song is looked
up with one search for its first artist and its title, among videos YouTube files under Music, and
the matcher every output shares picks the result that is the same recording. YouTube gives only a
video's title, channel and length, so the length does most of the work: a live version, a cover or
a ten-hour loop isn't chosen for a studio track. When YouTube Music's own version of a song and its
music video both match, YouTube Music's version usually wins. Expect fewer matches than on other
services. A song with no artist isn't searched for, since a title alone can't be told from a
stranger's. A video two songs of one playlist both name is written once.

Every answer is remembered, a match or no match, so a later run spends no search on a song it has
looked up, whichever of your applets looked it up. YouTube's rules allow keeping what it says for
30 days: a remembered video is checked with YouTube again after 25, and searched for again if it
has gone; a song with no match is searched for again after 30; and anything older is deleted. A
video YouTube has removed since is listed as unmatched and searched for again on the next run.

**A day at a time.** Your project may search YouTube 100 times a day, and each video added or
removed, and each playlist created, costs 50 of its 10,000 daily units. The output searches at most
100 songs a day and adds at most 180 videos, and leaves the rest of the quota for reading. When the
day's searches or units run out, the run still succeeds: a playlist shows how many of its songs are
in it so far, with the songs still to look up or add listed as unmatched, a playlist with none in
it yet is skipped until a later run, and the log says the quota resets at midnight Pacific time.
The next run carries on from what is remembered and what the playlist holds, so an applet that runs
once a day finishes a long playlist without your doing anything: about 100 new songs a day.

A playlist with nothing to write is skipped, and nothing is created for it.

## Limits

- Your Google Cloud project gets 10,000 units of quota a day, shared by everything that uses it.
  Reading costs a unit per 50 videos, plus one per playlist, so reading alone won't use it up. If
  the quota is used up, the input's run fails rather than read half a playlist, while the output
  ends normally and carries on the next day; it resets at midnight Pacific time.
- When YouTube slows requests down, the input waits up to two minutes in a run before it gives up.

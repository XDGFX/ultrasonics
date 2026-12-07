# YouTube

Reads playlists and your Liked videos from your YouTube account, and writes playlists to it. That
includes playlists you made in YouTube Music, because YouTube Music playlists are YouTube playlists.

ultrasonics reaches YouTube only through Google's official YouTube Data API, with a Google Cloud
project of your own, and nobody else holds a key to your account.

## Connecting

### Create your Google client

1. Open the [Google Cloud console](https://console.cloud.google.com/) and create a project. Set its
   audience to **Personal**, which means only the Google account that owns the project can
   connect, and its connection doesn't expire. If Personal isn't offered, **External** in
   **Testing** works too, but Google ends the connection every seven days.
2. In the project, enable **YouTube Data API v3**.
3. Create an OAuth client of type **Desktop app**, and copy its client ID and client secret. Google
   only shows the secret once, when you create the client. If you lose it, add a new secret on the
   client's page.
4. In ultrasonics, open **settings** and choose `youtube` under **services:**. Paste the client ID
   and secret into the wizard and save. The secret is stored encrypted.

There's no redirect URI to add, because a Desktop app client doesn't need one.

By connecting, you agree to [YouTube's Terms of Service](https://www.youtube.com/t/terms). Google's
privacy policy is at [policies.google.com/privacy](https://policies.google.com/privacy).

### Connect

Press **connect** in the wizard, sign in to Google if asked, and allow ultrasonics to
manage your YouTube account. The output needs that to change your playlists, and ultrasonics
doesn't ask for anything beyond YouTube.

Google sends you back to `127.0.0.1` on the machine you're using. If you opened ultrasonics at
`http://127.0.0.1`, you land back in the wizard, connected. From any other address, such as
`http://192.168.1.50:5000` or an HTTPS address, the page Google sends you to won't load. That's
expected. Copy the address from the browser's address bar, paste it into the wizard's box,
**paste the address you landed on:**, and press **finish connecting**.

If Google says it doesn't recognise the client, choose **use a different app** and enter the client
ID and secret again.

### When it asks you to reconnect

A run fails with a reconnect action when Google ends the connection. That happens every seven days
for a project in Testing, after six months unused, or when you remove ultrasonics' access from your
Google account. **test** also tells you when the API isn't enabled in your project, or when your
Google account doesn't have a YouTube channel yet.

If you connected before ultrasonics could write to YouTube, you were only asked to let it read.
Runs ask you once to connect again, so you can allow it to change your playlists.

## Input

Choose what to read under **source**:

- **all my playlists**: every playlist you own. **leave out** skips playlists by name, using
  [the name filter](/plugins/#name-filter). A playlist you saved from another channel isn't
  included, so paste its link under **playlists i choose** instead.
- **playlists i choose**: only the playlists you paste, in the order you paste them. Any YouTube or
  YouTube Music link with `list=` in it works, and so does the ID on its own. A playlist listed
  twice is read once.
- **liked videos**: your Liked videos as one playlist, with the **playlist name** you give, newest
  first by when you liked them. YouTube Music's Liked music isn't available to the API.

Each playlist keeps its name, description and YouTube ID, and its videos stay in YouTube's order.

YouTube knows a video's title, its channel and its length, but not its artist or album, so
ultrasonics works those out. A YouTube Music song, on a channel called `<Artist> - Topic`, carries
its title, its artists and its length, plus its album and release date when the video's
description gives them.

Any other video is read from its title. Decorations such as `(Official Video)` or `[HD]` are
removed, and a title like `Artist - Song` gives the artist and the song. `Song - Artist` on the
artist's own channel is read the right way round. If there's no dash, the channel is the artist,
minus any trailing `VEVO`. Anything else in brackets, such as `(Live at Wembley)` or
`(feat. Someone)`, stays in the title. These videos carry no length, since a video often runs
longer than its song.

**videos** chooses what gets read. **music**, the default, keeps YouTube Music songs and the videos
YouTube files under Music, and leaves out the rest, such as tutorials and trailers. **all** keeps
every video.

A playlist you choose that YouTube won't return or can't read is skipped with a warning that names
it in the log. Inside a playlist, deleted and private videos, videos that aren't music, and videos
left with no title are skipped with a warning too, summed up once per playlist.

## Output

The output writes each playlist it receives to a playlist on your YouTube account. It only ever
writes to playlists you own, never to Liked videos, and for each source playlist it uses the first
of these that exists:

1. Its own YouTube playlist, if it was read from YouTube. It's written back to itself, whatever
   it's called now.
2. The YouTube playlist this applet wrote it to before, so renaming either one keeps it writing to
   the same playlist.
3. Your playlist with exactly its name, ignoring spaces at either end. If two or more have that
   name, the playlist is skipped, since the output can't tell which one is meant.
4. A new playlist with its name and description, private, unlisted or public according to **new
   playlists**. Private is the default, and YouTube limits how many public playlists a channel can
   create in a day.

Two source playlists with the same name, neither written before, get a YouTube playlist
each, and the log warns that two playlists now share the name.

**Existing playlists:**

- **append**, the default, adds the videos the playlist doesn't already hold to the end, in the
  source's order.
- **update** also removes the videos the source doesn't have, once none of the playlist's songs is
  waiting for quota. It doesn't reorder the playlist, because moving a video costs as much quota as
  adding one.

The output only sets a playlist's description and visibility when it creates the playlist.

A song read from YouTube is written as the same video. Any other song is looked up with one search
for its first artist and its title, among the videos YouTube files under Music, and the matcher
every output shares picks the result that's the same recording. YouTube only gives a video's title,
channel and length, so the length does most of the work, and a live version, a cover or a ten-hour
loop isn't chosen for a studio track. When YouTube Music's own version of a song and its music video
both match, YouTube Music's version usually wins. Expect fewer matches than on other services. A
song with no artist isn't searched for, since a title alone can't be told apart from a stranger's.
If two songs in one playlist name the same video, it's written once.

Every answer is remembered, whether it's a match or not, so a later run doesn't spend a search on a
song that's already been looked up, whichever of your applets looked it up. YouTube's rules allow
keeping what it says for 30 days. A remembered video is checked with YouTube again after 25 days,
and searched for again if it's gone. A song with no match is searched for again after 30, and
anything older is deleted. A video YouTube has removed since is listed as unmatched and searched
for again on the next run.

Your project may search YouTube 100 times a day, and every video added or removed, and every
playlist created, costs 50 of its 10,000 daily units. The output searches at most 100 songs a day
and adds at most 180 videos, leaving the rest of the quota for reading. When the day's searches or
units run out, the run still succeeds. A playlist shows how many of its songs are in it so far,
with the songs still to look up or add listed as unmatched. A playlist with nothing in it yet is skipped
until a later run, with a note in the log that the quota resets at midnight Pacific time. The next
run carries on from what's remembered and what the playlist holds, so an applet that runs once a
day finishes a long playlist without you doing anything, at about 100 new songs a day.

If a playlist has nothing to write, it's skipped and nothing is created for it.

## Limits

Your Google Cloud project gets 10,000 units of quota a day, shared by everything that uses it.
Reading costs a unit per 50 videos, plus one per playlist, so reading on its own won't use it up.
If the quota is used up, the input's run fails instead of reading half a playlist, while the output
ends normally and carries on the next day. The quota resets at midnight Pacific time.

When YouTube slows requests down, the input waits up to two minutes in a run before it gives up.

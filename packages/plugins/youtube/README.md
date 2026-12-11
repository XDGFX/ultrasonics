# YouTube

Reads playlists and your Liked videos from your YouTube account, and writes playlists to it. That
includes playlists you made in YouTube Music, which are YouTube playlists too.

ultrasonics reaches YouTube only through Google's official YouTube Data API, with a Google Cloud
project of your own. Nobody else holds a key to your account.

## Connecting

### Create your Google client

1. Open the [Google Cloud console](https://console.cloud.google.com/) and create a project. Set its
   audience to **Personal**: only the Google account that owns the project can connect, and the
   connection doesn't expire. If Personal isn't offered, **External** in **Testing** works too, but
   Google ends the connection every seven days.
2. In the project, enable **YouTube Data API v3**.
3. Create an OAuth client of type **Desktop app**. Copy its client ID and client secret. Google
   only shows the secret once; if you lose it, add a new secret on the client's page.
4. In ultrasonics, open **settings** and choose `youtube` under **services:**. Paste the client ID
   and secret into the wizard and save. The secret is stored encrypted.

There's no redirect URI to add.

By connecting you agree to [YouTube's Terms of Service](https://www.youtube.com/t/terms). Google's
privacy policy is at [policies.google.com/privacy](https://policies.google.com/privacy).

### Connect

Press **connect** in the wizard, sign in to Google if asked, and allow ultrasonics to manage your
YouTube account. The output needs that to change your playlists. ultrasonics asks for nothing
beyond YouTube.

Google then sends you to `127.0.0.1` on the machine you're using:

- If you opened ultrasonics at `http://127.0.0.1`, you land back in the wizard, connected.
- From any other address, such as `http://192.168.1.50:5200` or an HTTPS address, the page may not
  load. That's expected either way: copy the address from the address bar, paste it into **paste
  the address you landed on:** in the wizard, and press **finish connecting**.

If Google doesn't recognise the client, the wizard says `That client ID and secret weren't
recognised. Choose "use a different app" and enter them again`. Do that.

### When it asks you to reconnect

A run fails and offers to reconnect when Google ends the connection:

- every seven days, for a project in Testing;
- after six months unused;
- when you remove ultrasonics' access from your Google account.

Connecting checks the connection too. If the API isn't enabled in your project, or your Google
account has no YouTube channel yet, the wizard says **✗ couldn't connect** and why.

If you connected before ultrasonics could write to YouTube, runs ask you to connect again once, so
you can allow it to change your playlists.

## Input

Choose what to read under **source**:

- **all my playlists**: every playlist you own. **leave out** skips playlists by name, using
  [the name filter](/plugins/#name-filter). A playlist you saved from another channel isn't
  included: paste its link under **playlists i choose**.
- **playlists i choose**: only the playlists you paste, in that order. Any YouTube or YouTube Music
  link with `list=` in it works, as does the ID on its own.
- **liked videos**: your Liked videos as one playlist, called whatever you put in **playlist
  name**, newest first. YouTube Music's Liked music isn't available.

**videos** chooses which videos are read:

- **music** (the default) keeps YouTube Music songs and videos YouTube files under Music, and leaves
  out the rest, such as tutorials and trailers.
- **all** keeps every video.

Each playlist keeps its name, description and YouTube ID, and its videos stay in YouTube's order.
Liked videos has only its name.

YouTube knows a video's title, channel and length, but not its artist or album, so ultrasonics
works them out:

- **A YouTube Music song**, on a channel called `<Artist> - Topic`, carries its title, artists and
  length, and its album and release date when the video's description gives them.
- **Any other video** is read from its title. Decorations such as `(Official Video)` or `[HD]` are
  removed, and a title such as `Artist - Song` gives the artist and the song. With no dash, the
  channel is the artist, without a trailing `VEVO`. Anything else in brackets, such as
  `(Live at Wembley)` or `(feat. Someone)`, stays in the title. These songs carry no length, since
  a video often runs longer than its song.

These are skipped with a warning:

- a playlist YouTube won't return or can't read;
- deleted and private videos, videos that aren't music, and videos left with no title.

## Output

Only playlists you own are written to, never Liked videos. For each playlist it receives, the output
writes to the first of these that exists:

1. the YouTube playlist it was read from, whatever it's called now;
2. the YouTube playlist this applet wrote it to last time, even if you've renamed either since;
3. your playlist with the same name (if there's more than one, the playlist is skipped);
4. a new playlist with its name and description, private, unlisted or public as **new playlists**
   says. Private is the default. YouTube limits how many public playlists a channel can create in a
   day.

**existing playlists**:

- **append** (the default) adds the videos the playlist doesn't already have, at the end, in the
  source's order.
- **update** also removes the videos the source doesn't have, once none of the playlist's songs are
  waiting for quota. It doesn't reorder the playlist.

The description and visibility are only set when the output creates a playlist.

**Matching.** A song read from YouTube is written as the same video. Any other song is looked up
with one search for its first artist and title, among videos YouTube files under Music, and
ultrasonics' matcher picks the result that's the same recording. Length does most of the work, so
a live version, a cover or a ten-hour loop isn't chosen for a studio track. Expect fewer matches
than on other services. A song with no artist isn't searched for.

Every search result is remembered, match or no match, so a later run doesn't search for that song
again, whichever of your applets looked it up. YouTube only lets ultrasonics keep its answers for
30 days, so a match is checked again after 25 days, and a "no match" is dropped after 30 days and
searched for again. A video YouTube has since removed is listed as unmatched and searched for again
on the next run.

**A day at a time.** YouTube's daily quota limits how much the output does:

- at most 100 searches a day;
- at most 180 videos added a day. Each video added or removed, and each playlist created, costs 50
  of your project's 10,000 daily units, and the output keeps some back for reading.

When either runs out, the run still succeeds. Songs still to look up or add are listed as
unmatched, and a playlist with nothing in it yet is skipped. The quota resets each day at midnight in California, and the next run carries on where this one stopped. So an applet that runs once a day finishes a long
playlist on its own, at about 100 new songs a day.

A playlist with nothing to write is skipped, and nothing is created for it.

## Limits

- **Your project's quota** is 10,000 units a day, shared by everything that uses the project.
  Reading costs about two units per 50 videos, plus one per playlist, so reading alone won't use it
  up. If the quota runs out while reading, the input's run fails rather than read half a playlist.
- **Rate limits.** When YouTube slows requests down, ultrasonics waits and tries again, at most
  three times for each request. If a request is still refused, or the waiting passes two minutes in
  one run of the input or of the output, the run fails.

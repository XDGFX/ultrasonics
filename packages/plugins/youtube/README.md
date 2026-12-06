# YouTube

Reads playlists and your Liked videos from your YouTube account, including playlists you made in
YouTube Music: YouTube Music playlists are YouTube playlists.

ultrasonics reads YouTube only through Google's official YouTube Data API, with a Google Cloud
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

Press **connect** in the wizard, sign in to Google if asked, and allow ultrasonics to see your
YouTube account. It asks to read and nothing more.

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

## Limits

- Your Google Cloud project gets 10,000 units of quota a day, shared by everything that uses it.
  Reading costs a unit per 50 videos, plus one per playlist, so reading alone won't use it up. If
  the quota is used up, the run fails rather than read half a playlist; it resets at midnight
  Pacific time.
- When YouTube slows requests down, the input waits up to two minutes in a run before it gives up.

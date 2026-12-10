# what was dropped from v1, and why

Version 2 is a rewrite, and a few things version 1 had didn't come across. This page lists each one, why it went, and what to use instead. When you upgrade, the importer reports every applet it skipped for one of these reasons: see [upgrading from v1](/v1/upgrading).

## plugins

### system command

Version 1's `system command` output ran a shell command of your choosing. Version 2 doesn't run shell commands:

- A default install has no login. A command field would let anyone who can reach ultrasonics run any command.
- The tools people ran live on the server or in other containers, not in ultrasonics' own container, so a command run there couldn't reach them.

Instead:

- To send a run's playlists to another tool, or to run a command on your server, use the [webhook output](/plugins/webhook-output) with a small listener on your server.
- To copy playlists to a car, a USB stick or a portable player, use the [folder export](/plugins/folder-export).
- [Connecting other tools](/connecting-other-tools) has a recipe for each.

To start an applet from your own script, call its [webhook](/schedules-and-webhooks#webhooks). The importer skips `system command` applets.

### spotify mixer

`spotify mixer` added songs similar to the ones in a playlist, from Spotify's recommendations. Spotify closed that part of its API to apps created after 27 November 2024, which includes any app you register now.

[Last.fm's modifier](/plugins/lastfm#modifier) takes its place: from each playlist, it makes a playlist of songs Last.fm says are similar. The importer skips `spotify mixer` applets, so rebuild any you want with it.

### the deezer output, and deezer's private playlists

Version 1's Deezer plugin read and wrote your own Deezer playlists, signed in through the ultrasonics-api proxy's app. Deezer no longer lets anyone register a new app, so there's no way to sign in to your account.

[Deezer's input](/plugins/deezer) still reads public Deezer playlists by their link, with no sign-in. Nothing in version 2 writes to Deezer. The importer skips every version 1 Deezer applet.

### rickroll and skeleton

`rickroll` and `skeleton` were samples in version 1, not features, and aren't in version 2.

## triggers

Version 1's `time trigger` and `webhook` were plugins in the applet's trigger column. In version 2, every applet has a schedule and a webhook of its own, set in the builder's **when:** column. See [schedules and webhooks](/schedules-and-webhooks).

- **Any trigger runs the applet.** In version 1, an applet with two triggers ran only when both had fired.
- **A schedule follows your time zone.** A version 1 daily run moved by an hour when daylight saving started or ended. A version 2 daily schedule keeps its time.
- **The importer brings a `time trigger` across as a schedule.** An applet keeps only its first. A version 1 month becomes days, and the import report says when a schedule changed.
- **The importer doesn't bring a `webhook` across**, because version 2's needs a new secret token. It lists each applet that had one, so you can add a webhook to it and give the new address to whatever called the old one.

## settings

### regular expressions in name filters

Version 1's playlist name filters were regular expressions. Version 2's are simpler: commas between names, `*` for any run of characters and `?` for one, with case ignored. See [the name filter](/plugins/#name-filter).

The importer converts a filter that is plain text, or that means the same as a version 2 pattern. It reports any other for you to rewrite by hand.

### the fuzzy ratio

Version 1's `fuzzy ratio` setting was a score out of 100 that two songs had to reach to count as the same. Version 2 matches songs another way, with no score to set, so the importer doesn't bring it across.

## the ultrasonics-api proxy

Version 1 signed in to Spotify, Last.fm and Deezer through ultrasonics-api, a server that held the project's own keys for those services. It stopped working in November 2022, and version 2 doesn't use it.

Instead, you [register your own app with Spotify](/plugins/spotify#connecting) and [get your own Last.fm API key](/plugins/lastfm#connecting), so your connections don't depend on a server anyone else runs.

## third-party plugins and the `/plugins` folder

Version 1 loaded extra plugins from a folder mounted at `/plugins`. Version 2 runs only the plugins built into its image, and there's no way to add your own. You can remove the `/plugins` volume from your compose file.

## the manual and systemd installs

Version 1's README described installing it by hand with Python, and running it as a systemd service. Version 2 documents two ways to run it, neither from source: with Docker Compose, or as an app on Windows, Mac or Linux. See [install](/install).

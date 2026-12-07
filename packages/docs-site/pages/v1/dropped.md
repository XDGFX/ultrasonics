# what was dropped from v1, and why

Version 2 is a rewrite, and a few things version 1 had didn't come across. This page lists each one, why it went, and what to use instead. When you upgrade, the importer reports every applet it skipped for one of these reasons (see [upgrading from v1](/v1/upgrading)).

## plugins

### system command

Version 1's `system command` output ran a shell command of your choosing. Version 2 doesn't run shell commands. Its code is also meant to run a hosted service, where lots of people's accounts share one machine and none of them can be allowed to run commands on it. An install of your own still has just one account.

To start an applet from your own script, call its [webhook](/schedules-and-webhooks#webhooks). Nothing in version 2 runs a command when a run ends. The importer skips `system command` applets.

### spotify mixer

`spotify mixer` added songs similar to the ones in a playlist, from Spotify's recommendations. Spotify closed that part of its API to apps created after 27 November 2024, and every app you register now is newer than that, so version 2 can't build it.

[Last.fm's modifier](/plugins/lastfm#modifier) takes its place. From each playlist, it makes a playlist of songs Last.fm says are similar. The importer skips `spotify mixer` applets, so rebuild any you want with it.

### the deezer output, and deezer's private playlists

Version 1's Deezer plugin read and wrote your own Deezer playlists, signed in through the ultrasonics-api proxy's app. Deezer no longer lets anyone register a new app, and without one there is no way to sign in to your account.

[Deezer's input](/plugins/deezer) still reads public Deezer playlists by their link, with no sign-in. Nothing in version 2 writes to Deezer. The importer skips every version 1 Deezer applet.

### rickroll and skeleton

`rickroll` and `skeleton` were only ever samples in version 1, and they aren't in version 2.

## triggers

Version 1's `time trigger` and `webhook` were plugins in the applet's trigger column. In version 2 they aren't plugins any more. Every applet has a schedule and a webhook of its own to set in the builder's **when:** column (see [schedules and webhooks](/schedules-and-webhooks)).

In version 1, an applet with two triggers ran only when both had fired. In version 2, either one runs it.

Version 1 counted fixed seconds, so a daily run moved by an hour when the clocks changed. A version 2 schedule follows your time zone, and a daily one keeps its time.

The importer brings a `time trigger` across as a schedule, and an applet keeps only its first. A version 1 month becomes days, since version 1 counted a month as a fixed number of seconds. The import report tells you when a schedule changed.

The importer doesn't bring a `webhook` across, because version 2's needs a new secret token. It lists each applet that had one, so you can add a webhook to it and give the new address to whatever called the old one.

## settings

### regular expressions in name filters

Version 1's playlist name filters were regular expressions. Version 2's are simpler. You put commas between names, `*` stands for any run of characters and `?` for a single one, and case is ignored (see [the name filter](/plugins/#name-filter)).

The importer converts a filter that is plain text, or that means the same as a version 2 pattern, and reports any other for you to rewrite by hand.

### the fuzzy ratio

Version 1 had a `fuzzy ratio` setting, a score out of 100 that two songs had to reach to count as the same. Version 2 matches songs another way, which has no such score to set, so the setting has no counterpart and the importer doesn't bring it across.

## the ultrasonics-api proxy

Version 1 signed in to Spotify, Last.fm and Deezer through ultrasonics-api, a server that held the project's own keys for those services. It stopped working in November 2022, which broke version 1's Spotify for new users, and version 2 doesn't use it.

In its place, you [register your own app with Spotify](/plugins/spotify#connecting) and [get your own Last.fm API key](/plugins/lastfm#connecting). Your connections then don't depend on a server anyone else runs.

## third-party plugins and the `/plugins` folder

Version 1 loaded extra plugins from a folder mounted at `/plugins`. Version 2 runs only the plugins built into its image, and doesn't read `/plugins`, so you can remove that volume from your compose file. There's no way to add a plugin of your own.

## the manual and systemd installs

Version 1's README described installing it by hand with Python, and running it as a systemd service. Version 2 documents just one install, with Docker Compose (see [install with docker compose](/install)).

# building an applet

An applet is a saved sync: it reads playlists from somewhere, can change them on the way through, and writes them somewhere else.

## the applet and its sentence

Open an applet from **applets** with **✎**, or make one with **new applet**. The builder has four columns:

- **inputs:** the plugins that read playlists. You need at least one.
- **modifiers:** the plugins that change the playlists, such as merging them. Optional.
- **outputs:** the plugins that write the playlists. You need at least one.
- **when:** the applet's **schedule** and **webhook**. Both are optional.

Above the columns, a sentence says what the applet does. The applets list shows it too:

- `take spotify, and put it in plex, every day at 07:00`
- `take local-playlists, playlist-merger it, and put it in plex and custom-file, every day at 03:00 or on webhook`
- `take lastfm, and put it in spotify, manual only`

`manual only` means the applet has no schedule or webhook, so it runs only when you run it. [Schedules and webhooks](/schedules-and-webhooks) covers both.

## inputs, modifiers and outputs

Choose **+ input**, **+ modifier** or **+ output** at the foot of a column, pick a plugin from the panel on the right, and fill in its settings there. [The plugins](/plugins/) list what each plugin can be, and each plugin's page lists its settings.

Some plugins also have settings shared by every applet, such as where your music folder is. Set those under **settings**, then **plugins:**, then **✎** beside the plugin.

A slot warns you when it isn't ready:

- **⚠ spotify not connected** (with that service's name): it uses a service you haven't connected. Its panel links to the service's wizard.
- **✗ 2 to fix**: some of its settings need fixing.

Use **↑** and **↓** to move a slot within its column, and **×** to remove it.

A run goes through the columns in order, and top to bottom within each:

1. **Inputs** run one after another, and their playlists are put together in that order.
2. **Modifiers** run one after another, each on what the one before it returned.
3. **Outputs** each get the same playlists, from the last modifier (or from the inputs if there are none), and run one after another.

If an input or a modifier fails, the run stops there and no output runs. If an output fails, the outputs after it still run.

## mode

Each plugin works on whole **playlists**, on a flat list of **songs**, or on both. Its page gives this as its **mode**. If an output that works only on songs is given several playlists, it still gets all of them, and the run's log warns:

> "name of the plugin" works on songs, but was given 3 playlists

## saving, running, enabling and disabling

- **save** keeps the applet. Nothing you change takes effect until you save, and the builder asks **leave without saving?** if you try to leave first.
- **▶ run now** runs the saved applet straight away and opens the run. It appears once you've saved the applet, and is greyed out while you have unsaved changes. You can also run an applet with **▶** on the applets list, or with **▶ run again** on one of its runs.
- **enabled**, beside the name, turns the applet's schedule and webhook on and off. Turn it off and save, and only **▶ run now** runs it. New applets start enabled. Disable one you're still building, or only want to run by hand for a while.
- **×** on the applets list deletes an applet, and its runs with it.

## reading a run

A run opens at its own address and updates as it goes. You can leave and come back, or open it later from the applets list: the glyph beside each applet opens its last run.

The heading is the run's id and what it wrote, such as `run <id> · 120 songs written to plex` or `run <id> · nothing written`. Under it:

- **status:** where the run is, or how it ended (see [how a run ends](#how-a-run-ends)).
- **by:** what started it: `manual`, `schedule` or `webhook`.
- **at:** and **took:** when it started, and how long it took.

### stages and counts

Each input, modifier and output is a stage, shown left to right. A stage shows **⟳** while it runs, **✓** when it's finished and **✗** if it failed. Between two stages, a count such as `240 songs · 3 playlists` says what one passed to the next.

A failed stage shows a code and a message, such as `misconfigured: …` or `reconnect: …`. If a service needs connecting again, the stage has a button such as **reconnect spotify** that opens the service's wizard.

A stage that had songs or playlists rejected shows how many, such as **4 rejected** (see [rejections](#rejections)).

### written, skipped and failed playlists

Each output that finished has a table with one row per playlist:

- **result**: **written**, **skipped** (the output chose not to write it) or **failed** (it tried and couldn't). **reason** says why.
- **matched**: how many of the playlist's songs were written, such as `118 of 120`.
- **unmatched**: the songs of a written playlist that weren't written.

An output that failed as a whole shows its code and message instead of the table.

### unmatched songs

A song is unmatched when the output couldn't find it on its service, or the service refused it. Plex, for example, refuses a song that's already in the playlist. Unmatched songs don't change how a run ends: a run that wrote every playlist but left songs unmatched still succeeded.

Each output's plugin page says how it looks for songs, and why one might end up unmatched, under **Output** and **Limits**.

### rejections

A rejection is a song or playlist that ultrasonics dropped because a plugin returned something invalid, such as a song with no title. It's always the plugin's fault, never yours. **rejected:** lists each one and what was wrong, up to 50 for each stage. A run with any rejection ends partial at best.

### the log

The log at the foot of the run is everything the run wrote as it went, including any warnings. Each line shows the time, its level, and where it came from: `runner`, or a plugin's name. A very long log keeps its beginning and end, with a line such as `5000 lines omitted` between them.

ultrasonics keeps the last 100 runs of each applet.

## how a run ends

| status | glyph | means |
|---|---|---|
| succeeded | ✓ | Every output wrote or skipped every playlist, and nothing was rejected. |
| partial | ◐ | Something was written, but not everything: an output failed, a playlist failed, or something was rejected. |
| failed | ✗ | Nothing was written, and something went wrong. |
| interrupted | ↯ | ultrasonics stopped while the run was going. |

The applets list shows `⟳` while an applet is running and `⋯` while it's queued. Otherwise it shows the glyph of the applet's last run, or `·` if it has never run.

**Interrupted** means ultrasonics stopped mid-run: you quit the app, or the container stopped or restarted, for example when it reached its memory limit. The run keeps what it recorded so far, and isn't run again by itself.

**A failed run is tried once more**, about five minutes later, when a schedule or webhook started it and the failure may pass: a plugin threw an error, or an output couldn't write a playlist. The run's log then ends with:

> Nothing was written and the failure may pass, so the applet will be retried once in 5 minutes

The retry is a run of its own. There's no retry:

- if the retry fails too;
- if the failure needs you, such as a service to reconnect or settings to fix;
- if the run took too long;
- for a run you started with **▶ run now**;
- for a partial run, since running it again would repeat what it already wrote.

A retry is dropped if another run of the applet starts first, if you disable the applet, or if ultrasonics restarts before it's due.

A run can last an hour. A plugin still going after that is stopped, and its stage fails with `timed-out`.

## what queued means

An applet runs once at a time. If something starts it while it's already running, the new run waits until the current one finishes, and the applet shows **queued** on the applets list. **▶ run now** says:

> queued: it will run when the current run finishes

At most one run waits. Anything else that starts the applet meanwhile joins that run, so a flood of webhook calls never builds a backlog.

- A queued run from a schedule or webhook doesn't start if you disable the applet first. One from **run now** still does.
- A queued run is lost if ultrasonics stops before it starts.

Different applets can run at the same time.

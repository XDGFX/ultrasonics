# building an applet

An applet is a saved sync. It reads playlists from somewhere, can change them on the way through, and writes them somewhere else. This page shows you how to build and run one, and how to read what a run did.

## the applet and its sentence

Open an applet from **applets** with **✎**, or make one with **new applet**. The builder has four columns:

- **when:** the applet's triggers, its **schedule** and its **webhook**. Both are optional.
- **inputs:** the plugins that read playlists. An applet needs at least one.
- **modifiers:** the plugins that change the playlists, such as merging them. Optional.
- **outputs:** the plugins that write the playlists. An applet needs at least one.

Above the columns, the builder sums up what the applet does in one sentence, and the applets list shows the same sentence beside each applet's name. Triggers come first, then the inputs, any modifiers and the outputs:

- `when every day at 07:00, take spotify, and put it in plex`
- `when every day at 03:00 or on webhook, take local-playlists, playlist-merger it, and put it in plex and custom-file`
- `manual only: take lastfm, and put it in spotify`

`manual only` means the applet has neither a schedule nor a webhook, so it only runs when you run it. There's nothing wrong with that: it's a valid applet. [Schedules and webhooks](/schedules-and-webhooks) covers the triggers.

## inputs, modifiers and outputs

Choose **+ input**, **+ modifier** or **+ output** at the foot of a column, and pick a plugin from the panel on the right. Its settings then show in that panel, and to change them later you choose the slot again. [The plugins](/plugins/) list what each plugin can be, and each plugin's page lists every setting it has.

Some plugins also have settings that apply to every applet, such as where your music folder is. Set those once under **settings**, then **plugins:**, then **✎** beside the plugin.

If a slot uses a service you haven't connected, it shows **⚠ spotify not connected** (with that service's name), and its panel links to the service's wizard. If a slot's settings need fixing, it shows how many, as **✗ 2 to fix**.

A run goes through the columns in order:

1. Inputs run one after another, top to bottom, and their playlists are put together in that order.
2. Modifiers run one after another, top to bottom, each on what the one before it returned.
3. Outputs each get the same playlists, from the last modifier, or from the inputs if there are none. They run one after another, top to bottom.

Use **↑** and **↓** on a slot to move it up or down its column, and **×** to remove it.

If an input or a modifier fails, the run stops there and no output runs. If an output fails, the outputs after it still run.

## mode

Each plugin works on whole **playlists**, on a flat list of **songs**, or on both, and its page gives this as its **mode**. If an output that only works on songs is given several playlists, it still gets all of them, and the run's log warns:

> "name of the plugin" works on songs, but was given 3 playlists

You'll never see this warning from an output whose mode includes playlists.

## saving, running, enabling and disabling

**save** keeps the applet. Nothing you change in the builder takes effect until you save it, and if you try to leave with unsaved changes, the builder asks **leave without saving?**

**▶ run now** runs the saved applet straight away and opens the run. It's greyed out while you have unsaved changes, because a run uses the saved applet. You can also run an applet with **▶** on the applets list, or with **▶ run again** on one of its runs.

**enabled**, beside the name, turns the applet's triggers on and off. A new applet starts enabled. If you turn it off and save, its schedule and webhook stop running it, but **▶ run now** still does. Disable an applet you're still building, or one you only want to run by hand for a while.

To delete an applet, choose **×** on the applets list. Its runs are deleted along with it.

## reading a run

A run opens at its own address and updates as it goes. You can leave it and come back, or open it later from the applets list, where the glyph beside each applet opens its last run.

The heading is the run's id followed by what it wrote, such as `120 songs written to plex`, or `nothing written`. Under it:

- **status:** where the run is, or how it ended (see [how a run ends](#how-a-run-ends)).
- **by:** what started it: `manual`, `schedule` or `webhook`.
- **at:** and **took:** when it started, and how long it took.

### stages and counts

Each input, modifier and output is a stage, shown left to right with its plugin and its column. A stage shows **⟳** while it runs, **✓** when it finished, and **✗** when it failed. Between two stages, a count such as `240 songs · 3 playlists` says what the first passed to the next.

A stage that failed shows why, as a code and a message, such as `misconfigured: …` or `reconnect: …`. If the cause is a service that needs connecting again, the stage has a button such as **reconnect spotify** that opens that service's wizard.

If a stage had songs or playlists rejected, it shows how many, such as **4 rejected** (see [rejections](#rejections)).

### written, skipped and failed playlists

Each output that finished has a table with one row per playlist:

- **result** is **written**, **skipped** or **failed**. A skipped playlist is one the output chose not to write, and a failed one is one it tried to write and couldn't. **reason** gives the output's code and message for both.
- **matched** is how many of the playlist's songs were written, out of how many it was given, such as `118 of 120`.
- **unmatched** lists the songs of a written playlist that weren't written, as title and artists.

An output that failed outright, not just for one playlist, shows its code and message in place of the table.

### unmatched songs

A song is unmatched when the output couldn't find it on its service, or the service refused it. Plex, for example, refuses a song that's already in the playlist. A run that wrote every playlist but left songs unmatched still succeeded, because unmatched songs never change how a run ends.

The output's plugin page explains how it looks for a song and why a song might end up unmatched, under **Output** and **Limits**.

### rejections

A rejection is a song or a playlist that ultrasonics dropped because what a plugin returned wasn't valid, such as a song with no title. That's always the plugin's fault, never yours. **rejected:** lists each one and what was wrong with it, along with its plugin, playlist and song. It shows at most 50 for each stage, then says how many more weren't shown. Any rejection at all means the run ends partial at best.

### the log

The log at the foot of the run is everything the run wrote as it went, from what ran and what each plugin reported to any warning. Each line has the time, its level and where it came from, which is either `runner` or a plugin's name. A very long log keeps its beginning and its end, with a line such as `5000 lines omitted` between them.

ultrasonics keeps the last 100 runs of each applet.

## how a run ends

| status | glyph | means |
|---|---|---|
| succeeded | ✓ | Every output wrote or skipped every playlist, and nothing was rejected. |
| partial | ◐ | Something was written, but not everything: an output failed, a playlist failed, or something was rejected. |
| failed | ✗ | Nothing was written, and something went wrong. |
| interrupted | ↯ | ultrasonics stopped while the run was going. |

The applets list shows these same glyphs beside each applet for its last run, and an applet that has never run shows `·`.

A run is interrupted when the container stops or restarts mid-run, for example when it hits its memory limit. When it stops, ultrasonics waits a few seconds for running runs to finish and marks the rest interrupted. An interrupted run keeps what it had recorded so far, and it's never run again by itself.

A failed run is tried once more when a schedule or webhook started it and the failure looks like it may pass (a plugin threw an error, or an output couldn't write a playlist). The run's log then ends with:

> Nothing was written and the failure may pass, so the applet will be retried once in 5 minutes

The retry starts between five and six minutes after the failed run ended, and it's a run of its own. If the retry fails too, it isn't tried again. There's no retry at all if the failure needs you to do something, such as reconnect a service or fix settings, or if the run took too long. A run you started with **▶ run now** is never retried, and neither is a partial run, since running it again would repeat what it already wrote. A retry is dropped if any other run of the applet starts first, if you disable the applet, or if ultrasonics restarts before it's due.

A run can last an hour. Any plugin still going at that point is stopped, and its stage fails with `timed-out`.

## what queued means

An applet runs once at a time. If something starts it while it's already running, the new run waits until the current one finishes, and the applet shows **queued** on the applets list. **▶ run now** says:

> queued: it will run when the current run finishes

Only one run waits. Anything else that starts the applet while one is waiting joins that run, so a flood of webhook calls or a slow applet never builds up a backlog. A waiting run doesn't exist yet, and gets its own page only when it starts.

If you disable the applet first, a queued run from a schedule or a webhook doesn't start, but one from **run now** still does. A queued run is lost if ultrasonics stops before it starts.

Different applets do run at the same time.

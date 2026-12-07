# schedules and webhooks

An applet runs when you press **▶ run now**, and also when one of its triggers fires, which is its **schedule**, its **webhook**, or either. You set both in the builder's **when:** column, and both stop while the applet is disabled.

## schedules

Choose **+ schedule** in the **when:** column. A new schedule runs every day at 07:00, starting today. To change it, choose it and use the panel on the right:

- **every**: `hour`, `day` or `week`.
- **how many**: how many of them between runs. Every 2 weeks is a count of 2. The most is a year's worth: 8760 hours, 365 days or 52 weeks.
- **from**: the date the schedule counts from.
- **at**: the time of day, as `HH:MM`.

Then **save** the applet. **remove schedule** takes the schedule off again. An applet has at most one schedule.

The schedule shows in the column, and in the applet's sentence, as `every day at 07:00`, or as `every 2 weeks from 01 nov at 07:00` for anything else.

### the time zone

When you add or change a schedule, it takes your browser's time zone, which the panel shows under the form as **time zone:**. The schedule then runs by that zone's clock, whatever zone the server is in.

### when it runs

The **from** date and **at** time give the first run, and each run after that is a whole number of steps later. If that first time is still to come, the schedule waits for it. If it's already passed, the schedule runs at the next step after now. Saving a schedule never starts a run by itself.

The applets list shows when each applet runs next, under **next**.

### clock changes

Days and weeks follow the clock on the wall. A schedule for every day at 03:00 runs at 03:00 before the clocks change and after.

Hours, though, are exact hours. A schedule for every 6 hours runs every 6 hours, and after a clock change its runs land an hour earlier or later on the clock. To keep a time of day, use days.

If the clocks go forward and a run's time doesn't exist that day, it runs once they've gone forward. If they go back and a run's time happens twice, it runs the first time round.

### when ultrasonics was down

If ultrasonics was stopped when a run was due, the applet runs once when it starts again, however many runs it missed. After that it's back on its usual times.

### disabling, re-enabling and editing

While the applet is disabled, its schedule doesn't run it. Enabling it again doesn't run anything to catch up, and the schedule waits for its next time after now. Changing the schedule works the same way, with the next run being the first one on the new schedule's times that's still to come.

The applets list still shows a **next** time for a disabled applet, but it won't run then unless you enable the applet first.

### up to a minute late

ultrasonics checks once a minute for an applet that's due, so a scheduled run starts up to a minute after its time. A run's **at:** shows when it actually started.

### a run that is still going

If an applet is still running when its next time comes, that run waits for it to finish and the applet shows **queued** (see [what queued means](/applets#what-queued-means)).

### a run that failed

A scheduled run that failed in a way that may pass is tried once more, about five minutes later, and **next** on the applets list shows that time until it starts. [How a run ends](/applets#how-a-run-ends) says which failures count.

## webhooks

A webhook is an address that runs the applet when something calls it, whether that's cron, a script, or another app such as Plex. It doesn't need a login. The address holds a secret token, and anyone who has it can run the applet, so treat it like a password.

### adding one

Save the applet first. Until you do, the panel says **save the applet first, then add its webhook.** Then choose **+ webhook** in the **when:** column, and the panel shows:

> call this url to run the applet:

followed by the address and a copy button, and:

> ⚠ it holds the token, and won't be shown again.

Copy it now. ultrasonics only keeps a fingerprint of the token, so it can't show you the address again, and from then on the panel says **a webhook is set. its token isn't shown again; regenerate it for a new one.**

The address is built from the one you opened ultrasonics at, such as `http://192.168.1.50:5000/api/hooks/<token>`. Whatever calls it has to be able to reach that address.

### regenerating and removing it

**regenerate** makes a new token and shows the new address once, and the old address stops working straight away. **remove webhook** removes the token. The old address stops working, and the applet keeps its schedule if it has one.

An applet has at most one webhook. If you lose the address, regenerate it.

### calling it

Any of these runs the applet. Replace `<token>` with the token from the address, which is the part after `/api/hooks/`:

```sh
# GET, for a tool that can send nothing else
curl http://192.168.1.50:5000/api/hooks/<token>

# POST
curl -X POST http://192.168.1.50:5000/api/hooks/<token>

# POST, with the token in a header instead of the address
curl -X POST -H "Authorization: Bearer <token>" http://192.168.1.50:5000/api/hooks
```

Any content type is accepted and the body is ignored, so a caller that posts a form, as Plex does, works too.

### what it answers

- `202` with `{"status":"started"}` means the applet started running.
- `202` with `{"status":"queued"}` means the applet was already running, so this run waits for it (see [what queued means](/applets#what-queued-means)).
- `404` with `{"message":"No applet has that webhook"}` means no applet has this token. It was mistyped, regenerated or removed, or its applet was deleted.
- `409` with `{"message":"That applet is disabled, so its webhook does not run it"}` means the applet is disabled. Nothing runs and nothing is queued. Enable the applet to use its webhook.

The answer comes back as soon as the run has started or queued, without waiting for the run to end. A run started by the webhook shows `webhook` under **by:**.

A webhook run that failed in a way that may pass is tried once more, just as a scheduled one is.

### from cron

A schedule covers every few hours, days or weeks. For anything it can't express, like weekdays only, call the webhook from cron, on the machine running ultrasonics or any other:

```sh
# Weekdays at 06:30
30 6 * * 1-5 curl -fsS -X POST -H "Authorization: Bearer <token>" http://192.168.1.50:5000/api/hooks
```

`-f` makes `curl` fail on a `404` or `409` and print the error, which cron mails to you if it's set up to. Putting the token in the header keeps it out of the address, which some tools log.

### behind a reverse proxy

With `AUTH_SOURCE=proxy`, ultrasonics still doesn't ask a webhook to log in, because its token is enough. A caller still has to reach ultrasonics through your proxy, though, and the proxy may ask it to log in. Either give the caller the proxy's login, such as `curl -u user:password` for basic auth, or set your proxy to let requests to `/api/hooks/` through without one. See [behind a reverse proxy](/reverse-proxy).

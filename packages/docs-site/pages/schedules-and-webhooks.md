# schedules and webhooks

An applet runs when you press **▶ run now**, and when its **schedule** or **webhook** fires. You set both in the builder's **when:** column. Neither runs a disabled applet.

## schedules

Choose **+ schedule** in the **when:** column. A new schedule runs every day at 07:00, from today. Choose it to change it in the panel on the right:

- **every**: `hour`, `day` or `week`.
- **how many**: how many of them between runs. Every 2 weeks is 2. The most is a year: 8760 hours, 365 days or 52 weeks.
- **from**: the date the schedule counts from.
- **at**: the time of day, as `HH:MM`.

Then **save** the applet. **remove schedule** takes it off. An applet has at most one schedule.

The schedule shows in the column and the applet's sentence as `every day at 07:00`, or as `every 2 weeks from 01 nov at 07:00` for anything else.

A schedule takes your browser's time zone when you add or change it. The panel's **time zone:** shows the zone the schedule keeps to. When that isn't your browser's, such as a schedule imported from v1, the sentence names it (`every day at 07:30 UTC`) and the panel says that changing the schedule moves it to your browser's zone. Opening the panel without changing anything leaves the zone alone. A schedule keeps to its zone's clock whatever zone the server is in.

### when it runs

- Runs fall on the **from** date and **at** time, and every step after it. Saving a schedule never starts a run on its own.
- The applets list shows the next run under **next**.
- A run starts up to a minute late. Its **at:** shows when it actually started.
- If your time zone has daylight saving, daily and weekly schedules keep their time of day when it starts or ends. Hourly ones move by an hour.
- If ultrasonics was down when a run was due, the applet runs once when it starts again, however many runs it missed.
- While the applet is disabled, its schedule doesn't run it, and enabling it again doesn't catch up. **next** may still show a time for a disabled applet, but it won't run then. An applet imported from version 1 shows `manual` or `on webhook` under **next** until you enable it.
- If the applet is still running when its next run is due, that run waits and the applet shows **queued**. See [what queued means](/applets#what-queued-means).
- A scheduled run that failed in a way that may pass is tried once more, about five minutes later, and **next** shows that time. [How a run ends](/applets#how-a-run-ends) says which failures count.

## webhooks

A webhook is an address that runs the applet when something calls it: cron, a script, or another app such as Plex. It needs no login. The address holds a secret token, and anyone who has it can run the applet, so keep it as you would a password.

To send a run's playlists to another tool instead, use the [webhook output](/plugins/webhook-output), as [connecting other tools](/connecting-other-tools) shows.

### adding one

Choose **+ webhook** in the **when:** column. On an applet you haven't saved yet, the webhook is created when you save. The panel then shows:

> call this url to run the applet:

followed by the address and a copy button, and:

> ⚠ it holds the token, and won't be shown again.

Copy it now: ultrasonics can't show you the address again. If you lose it, regenerate it.

The address is built from the one you opened ultrasonics at, such as `http://192.168.1.50:5200/api/hooks/<token>`. Whatever calls it must be able to reach that address.

The app shows an address such as `http://127.0.0.1:5200/api/hooks/<token>`, which only the same computer can call. To call it from anywhere else, first [open it to your network](/install#opening-it-to-your-network), then use your computer's network address in its place.

### regenerating and removing it

- **regenerate** makes a new token and shows the new address once. The old address stops working straight away.
- **remove webhook** removes the token, so the old address stops working. The applet keeps its schedule, if it has one.

An applet has at most one webhook.

### calling it

Any of these runs the applet. Replace `<token>` with the token from the address, the part after `/api/hooks/`:

```sh
# GET, for a tool that can send nothing else
curl http://192.168.1.50:5200/api/hooks/<token>

# POST
curl -X POST http://192.168.1.50:5200/api/hooks/<token>

# POST, with the token in a header instead of the address
curl -X POST -H "Authorization: Bearer <token>" http://192.168.1.50:5200/api/hooks
```

Any content type is accepted and the body is ignored, so a caller that posts a form, as Plex does, works too.

### what it answers

- **`202`** with `{"status":"started"}`: the applet started running.
- **`202`** with `{"status":"queued"}`: the applet was already running, so this run waits for it. See [what queued means](/applets#what-queued-means).
- **`404`** with `{"message":"No applet has that webhook"}`: no applet has this token. It was mistyped, regenerated or removed, or its applet was deleted.
- **`409`** with `{"message":"That applet is disabled, so its webhook does not run it"}`: the applet is disabled, so nothing runs or queues. Enable the applet to use its webhook.

It answers straight away, without waiting for the run to end. A webhook run that fails in a way that may pass is tried once more, as a scheduled one is.

### from cron

A schedule covers every few hours, days or weeks. For anything else, such as weekdays only, call the webhook from cron on any machine:

```sh
# Weekdays at 06:30
30 6 * * 1-5 curl -fsS -X POST -H "Authorization: Bearer <token>" http://192.168.1.50:5200/api/hooks
```

`-f` makes `curl` fail on a `404` or `409` and print the error, which cron mails you if it's set up to. Putting the token in the header keeps it out of the address, which some tools log.

### behind a reverse proxy

With the auth source `proxy`, a webhook still needs no login from ultrasonics: its token is enough. But the caller has to get through your proxy, which may ask it to log in. Either:

- give the caller the proxy's login, such as `curl -u user:password` for basic auth, or
- set your proxy to let requests to `/api/hooks/` through without one.

See [behind a reverse proxy](/reverse-proxy).

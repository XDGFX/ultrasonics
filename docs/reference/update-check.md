# The update check

How a self-hosted install learns that a newer release exists. The decision behind it is ADR-0038;
the code is `packages/server/src/update-check.ts`.

## The request

```
GET https://api.github.com/repos/XDGFX/ultrasonics/releases?per_page=30
Accept: application/vnd.github+json
X-GitHub-Api-Version: 2022-11-28
User-Agent: ultrasonics-update-check
```

That is all of it. It is anonymous, has no body, and reads the first page only.

**Sent:** the three headers above, the same on every install, and the three Bun's `fetch` adds to
any request (`Host`, `Connection`, `Accept-Encoding`). GitHub also sees what any HTTPS server sees:
the install's public address and the time.

**Not sent:** an install id (there is none), the running version, the account id, the operating
system, a cookie, a token, or anything read from the database. The URL has no query beyond
`per_page`.

Redirects are followed, because GitHub answers a renamed repository with one. The request is
abandoned after 10 seconds.

## What is read from the answer

Four fields of each release, through a Zod schema that drops the rest: `tag_name`, `prerelease`,
`draft` and `published_at`. The release's notes are never read, stored or shown. The link the UI
offers is built by the server as `https://github.com/XDGFX/ultrasonics/releases/tag/<tag>`, and
only from a tag that parsed as a version, so no URL from the answer reaches the UI.

## Which release is offered

- Drafts, and tags that are not a SemVer version (one leading `v` allowed), are skipped.
- Only a release newer than the running version counts. v1's releases are in the same list and
  drop out by ordering.
- A release published less than an hour ago is skipped: publishing it is what starts the build of
  its image, so until then there is nothing to pull. When a newer release is skipped for this
  reason alone, the record keeps `recheckAt`, the time it will have settled, and the next attempt
  comes then (plus up to 9 minutes) rather than a day later. That holds across a restart.
- A release is stable when its version has no pre-release part and GitHub does not flag it as a
  pre-release. A stable install is offered the highest newer stable release. An install whose own
  version has a pre-release part is a beta install, and is offered the highest newer release of
  either kind (ADR-0033).

## When it runs

- Never during boot and never on a request: the checker has its own timer, apart from the
  scheduler's tick. `GET /api/instance` reads what the last check stored.
- The first attempt is 1 to 10 minutes after boot, at random, and only if one is due. Each later
  attempt is 24 hours plus 0 to 60 minutes after the one before.
- An attempt is due when the running version has made none, or its last was at least 24 hours ago,
  or the `recheckAt` it stored has passed. The time is stored before the request is sent, so a
  container restarting in a loop still asks once a day.
- With the daily check switched off, the timer still fires but asks nothing; it reads the switch
  again each time, so turning it back on needs no restart.
- **check now** on the settings screen (`POST /api/instance/update/check`) makes one attempt at
  once, whether or not the daily check is on. It shares an attempt already in flight.
- An open page reads `GET /api/instance` again when it comes back into view and every 15 minutes,
  so a release found while it was open shows without a reload.
- A record made by a different running version is ignored, so an upgrade or downgrade starts
  clean.

## Offline, or GitHub unavailable

Nothing the user can see. No connection, a timeout, a status other than `200` (a spent rate limit
is `403` or `429`) and an answer that does not parse are all the same: one `debug` log line, the
last known result is kept, and the next attempt is the next daily one. There is no retry, no
`warn` or `error` line, and nothing in the UI.

## Settings

| Setting | Values | Default | Effect |
|---|---|---|---|
| `UPDATE_CHECK` | `on`, `off` | unset | Sets the daily check over the switch on the settings screen, which then shows "set by UPDATE_CHECK" and can't be changed. `off` means no request is made unless someone presses **check now**. Any other value refuses boot, so a typo cannot leave it on. |
| `LOG_LEVEL` | `debug` | unset | `debug` prints debug lines, which is where a failed check is logged. Any other value is as unset. |

Unset, the settings screen's switch decides, and it is on until someone turns it off (ADR-0046).
Boot logs which way it went, after the listening line.

The check also never runs:

- on a build with no release version (`0.0.0-dev`): a source checkout, or an image built without
  the `VERSION` stamp;
- when `AUTH_SOURCE` is `oauth`, the hosted tier's source.

## What is stored

Two keys in `instance_settings`, read and written only through `operator-settings.ts`:

- `update-check`: `{ runningVersion, attemptedAt, latest: { version, tag, publishedAt } | null,
  recheckAt? }`, written by the checker.
- `update-dismissed`: `{ version }`, written by `POST /api/instance/update/dismiss`.
- `update-check-daily`: `{ on }`, the settings screen's switch, written by
  `PUT /api/instance/update-check`. Absent until someone uses it.

## The API

`GET /api/instance` carries `updateCheck` (whether this install checks daily) and `update`, which
is `{ version, url, publishedAt }` when a newer release is known and not dismissed, and `null`
otherwise.

`GET /api/instance/update-check` answers `{ on, fixed }`, or `null` on an install that can't check.
`PUT` with `{ "on": false }` sets the switch; while `UPDATE_CHECK` is set (`fixed`) a change answers
`422`. `POST /api/instance/update/check` answers `{ ok: true, update }`, with `update` the release on
offer, dismissed or not, or `null` when there's nothing newer; or `{ ok: false, message }` when
GitHub didn't answer. All three answer `404` on an install that can't check.

`POST /api/instance/update/dismiss` with `{ "version": "2.0.1" }` hides the notice for that
version and every older one. A version older than the one already dismissed changes nothing and
still answers `204`. It answers `404` on an install that can't check.

A newly found version is also logged once at `info`.

## Updating

`GET /api/instance` also carries `updates`: `in-app` in the desktop app, `docker` in the image
(which sets `ULTRASONICS_INSTALL=docker`), and `null` otherwise. The notice offers **update and
restart** for the first and the `docker compose pull` line for the second (ADR-0047).

`POST /api/instance/update/install` with `{ "version": "2.0.1" }` exists only in the desktop app, on
an install that checks; elsewhere it answers `404`. The version must be the one the stored record
offers, so the browser can't name another release. The app downloads `SHA256SUMS` and its own file
from `https://github.com/XDGFX/ultrasonics/releases/download/<tag>/`, with a constant
`User-Agent: ultrasonics-update` and nothing else about the install. A checksum that doesn't match
answers `{ ok: false, message }` and changes nothing. A Mac app opened where it was downloaded runs
from a read-only copy macOS made (App Translocation); the app asks the Security framework where the
original is and replaces that. One on a read-only volume, such as its disk image, is told to move
to Applications first. Otherwise it renames the new file into place,
answers `{ ok: true }`, stops as quit does, and starts the new release, which waits for the old
process to exit, opens no browser tab, and removes the copy set aside. The page polls
`GET /api/instance` until the version changes, then reloads.

While the install request is open, the page reads `GET /api/instance/update/progress` every half
second and draws a bar under the notice: `{ received, total }` in bytes for the release file
(`total` is `null` when GitHub sent no length), or `null` before the download starts and after a
failure. It stays full while the app restarts. Like install, it answers `404` outside the desktop
app.

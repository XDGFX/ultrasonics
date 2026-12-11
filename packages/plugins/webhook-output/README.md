# Webhook output

Sends each run's playlists to an address you choose, as signed JSON, so another program can act on
them: a tool with an HTTP API, or a small listener on your computer or server that runs a command.

This is not the applet's webhook. That one starts a run; this one sends what a run produced.

## Connecting

Every request is signed with a secret that only ultrasonics and your receiver know, so the receiver
can refuse requests from anyone else.

In ultrasonics, open **settings**, choose `webhook-output` under **services:**, enter a
**signing secret** and choose **test and save**.

- Use any long random text, at least 16 characters, such as one your password manager makes.
- Give your receiver the same text.
- It is stored encrypted and never shown again. To change it, enter a new one and update your
  receiver.

One secret signs the requests of every webhook output you add.

## Output

**address** is where each run's playlists are sent, such as
`http://192.168.1.10:9000/hooks/ultrasonics`.

- It must start `http://` or `https://`, and can't hold a username or password.
- It must be reachable from wherever ultrasonics runs: your computer for the app, the container
  with Docker. An address on your own network is fine.
- Its path and query are never written to the run's log, so a token in them stays out of it.

### what is sent

After each run, one `POST` with every playlist that has songs:

```json
{
  "version": 1,
  "delivery": "3f6c0a52-8a8e-4c1e-9d55-0f7c2b1e9a10",
  "sentAt": "2026-12-07T06:30:04.512Z",
  "applet": { "id": "<the applet's id>" },
  "run": { "id": "<the run's id>" },
  "playlists": [
    {
      "name": "Road trip",
      "description": "Long drives",
      "id": { "spotify": "4AbCdEfGhIjKlMnOpQrStU" },
      "songs": [
        {
          "title": "Example Song",
          "artists": ["First Artist", "Second Artist"],
          "album": "Example Album",
          "date": "2019-05",
          "isrc": "GBAAA1900001",
          "durationMs": 215000,
          "explicit": false,
          "location": "file:///music/First%20Artist/Example%20Song.flac",
          "id": { "spotify": "7XyZaBcDeFgHiJkLmNoPqR" }
        }
      ]
    }
  ]
}
```

- `delivery` is new for every request.
- `sentAt` is when the request was built, in UTC.
- A song has `title`, `artists` and `id`, and each of the other fields only when the run knows it.
  A field the song lacks is left out, never `null`.
- `version` stays `1` when a field is added, so ignore fields you don't know. Removing a field, or
  changing what one means, makes it `2`.

The request has these headers, and no others:

| header | value |
|---|---|
| `Content-Type` | `application/json` |
| `User-Agent` | `ultrasonics (+https://github.com/XDGFX/ultrasonics)` |
| `X-Ultrasonics-Delivery` | the body's `delivery` |
| `X-Ultrasonics-Signature-256` | `sha256=` and the signature, in lower-case hex |

### checking the signature

The signature is the HMAC-SHA256 of the body's exact bytes, keyed by the signing secret. Compute it
over the body as it arrived, before parsing it. In Python, with only the standard library:

```python
import hashlib
import hmac

SECRET = b"the signing secret you entered"


def is_from_ultrasonics(body: bytes, signature_header: str) -> bool:
    expected = "sha256=" + hmac.new(SECRET, body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature_header)
```

Refuse a request whose signature doesn't match. To refuse an old request, check `sentAt`.

### what to answer

- Any `2xx` answer marks the playlists written.
- Any other answer marks them failed, and the run shows the status.
- No answer within 30 seconds fails the output.

Answer first, then do the slow work, such as running a command, so the run isn't held up or timed
out.

### where to put it

Put the webhook output last among the applet's outputs. Outputs run one after another, top to
bottom, so when the request arrives every output above it has finished. A receiver can then read a
file a custom file output above it has just written. If that output failed, the file may be missing
or old, and the run shows it.

## Limits

- An empty playlist isn't sent. If every playlist is empty, no request is made.
- A redirect isn't followed. Enter the address it redirects to.
- A request is at most 16 MiB. Past that, nothing is sent and the run says so.
  The run's log gives a request's size when it's sent and when it's too large, so you can raise
  your receiver's limit if it needs it. When your receiver refuses a request, the log gives only
  its answer, such as `http://192.168.1.10:9000 answered 413.`
- A scheduled or webhook-started run that wrote nothing, after a failure that may pass, is retried
  once, 5 minutes later. So the same playlists can arrive twice. Each request is the whole of each
  playlist, not a change to it.
- `location` is the file's real path in the app. With Docker, it's the path inside the container,
  not on your host.

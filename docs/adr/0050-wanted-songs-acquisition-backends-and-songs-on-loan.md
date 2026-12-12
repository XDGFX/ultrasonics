# ADR-0050 — Wanted songs, acquisition backends, and songs on loan

**Status:** Accepted (Cal, 2026-12-12)
**Date:** 2026-12-12
**Builds on:** ADR-0020 (outputs return a result, with unmatched songs), ADR-0048 (recordings,
signals, the curator)

## Context

A self-hoster's library goes stale once they discover music elsewhere. Tools exist that send
missing songs to a downloader (SoulSync, Soularr, spotify-to-plex), and users hit the same friction
in all of them: whole albums fetched for one song, imports silently rejected, no rescan, and no way
to see why a song is stuck. A curator that may pick songs the user does not own also needs somewhere
to send them, without filling a library curated over years with songs nobody chose.

## Decision

1. **Wanted is an output's unmatched songs made lasting**, scoped to the target service, with a state
   and a reason visible to the user. On Spotify, a song found by the matcher has landed at once; one
   not in the catalogue stays wanted. On a library target, a song already owned has landed at once.
2. **A library target may have an acquisition backend.** Every backend does one thing: download a
   song and hand over the file. ultrasonics places the file in the library following the layout it
   finds there, asks the media server to scan that path, and matches again. A song has landed only
   once the media server has it. A file whose tags are too poor to place stays wanted, with that
   reason. slskd is the first backend.
3. **ultrasonics contains no downloader.** It calls one the user runs. Acquisition is self-host only.
4. **A song downloaded for a mix is on loan.** It sits in the library in its normal place, marked by a
   sidecar file beside it that says when, why and from which backend. The file never moves while it
   is in the library, so the media server's identity for it, its play history and its playlists are
   never at risk. Songs acquired because the user loved them elsewhere (Spotify Liked Songs) are not
   on loan.
5. **A song on loan is kept when it is rated or loved on any service.** Keeping removes the sidecar.
   A "keep or toss" playlist offers songs on loan that have been played through several times.
6. **A song on loan expires when no curation playlist holds it**, or at once on a thumbs-down. It
   moves to the expired cache outside the library, which acquisition checks before downloading again.
   The cache is cleared by size or age. ultrasonics deletes only files it placed itself.
7. **How freely a mix reaches for songs not owned is the applet's openness**, from only what the user
   owns (the default) to anything, behind a global weekly cap.

## Rejected

- **Downloader outputs that fire and forget.** They reproduce the friction above.
- **Lidarr as a backend.** It works on albums only, so one song brings a whole album into a curated
  library, and its import step is where most rejections happen.
- **Backends that place files themselves alongside ones that hand them over.** Two paths for one job.
- **A separate folder or library for songs on loan.** Plexamp plays one library at a time.
- **Moving a kept file into the library.** Plex sometimes treats a moved file as a new item,
  dropping its history and playlists; Jellyfin always does.
- **A fixed expiry period.** A song still in a mix is still wanted. Expiring unheard is not a
  negative signal either: the user may simply not have played that mix.

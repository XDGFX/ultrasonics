# Apple Music

This plugin reads shared Apple Music playlists by their link, using the public page that anyone
with the link can open. It doesn't use an Apple Account, and there's nothing to connect.

## Input

Paste the links of the playlists to read, separated by commas. In Apple Music, open the playlist and
choose **Share**, then **Copy Link**. A link looks like
`https://music.apple.com/au/playlist/road-trip/pl.u-AbCdEf123`.

Only `music.apple.com` playlist links work, and they need the two-letter country in them. The
country decides which catalogue the page shows, so the plugin keeps the one in your link. Anything
else is refused with a reason. That includes album and song links, a bare ID, an
`itunes.apple.com` link, and a link to a playlist in your own library, which only you can open. For
one of those, share the playlist and paste the shared link instead (it contains `pl.u-`).

Playlists are read one at a time, in the order you list them, and a playlist you list twice is only
read once. Each playlist keeps its name, description and Apple Music ID. Each song carries its
title, artists, album, length, whether it's explicit, and its Apple Music ID, where the page gives
them.

A playlist Apple Music no longer shows at that link is skipped with a warning, whether it was
deleted, is no longer shared, or isn't offered in that country. So is an empty playlist. Songs with
no title are skipped too, and the log counts them.

## Limits

Apple's public page only lists the first 300 songs of a playlist. If yours is longer, ultrasonics
only gets those 300, and it'll mention that in the log.

The page doesn't give ISRCs either, so an output matches these songs by title, artists, album and
length alone. Expect more unmatched songs than you'd get from a service that
gives ISRCs.

Only shared playlists can be read. The plugin can't read your library, your other playlists or your
listening, and it can't write anything to Apple Music.

If Apple changes its page, that can stop the plugin reading it at all. The run then fails, naming
what it couldn't find, until the plugin is updated.

Apple's website terms don't allow its pages to be read automatically. The plugin reads one page per
playlist per run and never several at once, and no Apple Account is involved. The risk is that
Apple blocks the address your install reads from.

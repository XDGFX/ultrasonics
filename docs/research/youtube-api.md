# Research: YouTube / YouTube Music playlists plugin

Researched 2026-12-06 against live primary sources. Items I could not confirm from a primary
source are marked **[unverified]**.

## Summary

- The official YouTube Data API v3 can read, create and edit a user's playlists, and YouTube
  Music playlists are ordinary YouTube playlists. There is no Spotify-style approval wall for a
  bring-your-own (BYO) Google Cloud project.
- The walls are **quota** and **metadata**. Since 1 June 2026 `search.list` has its own bucket of
  **100 calls/day**; writes cost 50 units from a 10,000/day bucket (200 inserts/day). The API
  returns **no ISRC, artist or album** — only video title, channel title and duration.
- Google now documents a **"Personal" OAuth user type** that removes verification, the 7-day
  token expiry and the unverified-app screen for a single-account app. This is the route for
  self-hosters.
- The unofficial route (ytmusicapi, youtubei.js) has real artist/album metadata and no quota, but
  needs **browser cookies** (OAuth has been broken for YouTube Music since August 2025) and
  breaches YouTube's terms.

## 1. Official route — YouTube Data API v3

### Capabilities

| Need | Method | Quota cost |
|---|---|---|
| List my playlists | `playlists.list` (`mine=true`) | 1 |
| List playlist items (50 per page) | `playlistItems.list` | 1 per page |
| Video details, incl. duration (50 ids per call) | `videos.list` | 1 per call |
| Create / update / delete playlist | `playlists.insert/update/delete` | 50 each |
| Add / move / remove an item | `playlistItems.insert/update/delete` | 50 each |
| Search | `search.list` | 1 per call, **own bucket of 100/day** |

Sources: https://developers.google.com/youtube/v3/determine_quota_cost (last updated
2026-12-03), https://developers.google.com/youtube/v3/docs/playlistItems/list,
https://developers.google.com/youtube/v3/docs/playlistItems/insert

- One item per insert call; there is no batch insert in the documented API.
- Documented insert errors include `videoAlreadyInPlaylist` (409),
  `playlistContainsMaximumNumberOfVideos` (403) and `playlistOperationUnsupported`.
  https://developers.google.com/youtube/v3/docs/errors
- The maximum playlist size is commonly cited as 5,000 items **[unverified]**.
- Help centre: "There's a limit to how many public playlists a channel can create each day across
  the YouTube main app, YouTube Music, and the YouTube API." Create playlists as private.
  https://support.google.com/youtube/answer/57792

### Are YouTube Music playlists the same objects?

- Yes for user playlists. Google: "Your playlists will show up on the Library tab of both the
  YouTube Music and YouTube apps." https://support.google.com/youtubemusic/answer/7205933
- A third-party ytmusicapi PR reads and creates YouTube Music playlists through
  `playlistItems.list` / `playlists.insert` with live tests, which corroborates this.
  https://github.com/sigma67/ytmusicapi/pull/1039
- Items are videos. A YouTube Music "song" is an auto-generated art-track video on an
  "<Artist> - Topic" channel; a music video is a different video ID for the same recording.
- **Liked videos** is playlist `LL`: "Populated with "LL" only for the channel owner", editable
  with `playlistItems.insert/delete`. https://developers.google.com/youtube/v3/docs/channels
- **Liked music** (`LM`) is a YouTube Music construct. Google's Data API docs do not mention it.
  Whether `playlistItems.list?playlistId=LM` works is **[unverified]**; the PR above falls back
  to an internal client for liked songs.
- **Library songs, albums, artists and uploads** are not exposed by the Data API (no resource
  exists for them). Unsupported playlist types "such as watch history or watch later return an
  empty list".
- Whether a playlist built on YouTube from non-music videos appears in YouTube Music is
  **[unverified]**; secondary sources say only music content surfaces there.

### Quota

- Default: "100 `search.list` calls, 100 `videos.insert` calls, and 10,000 units per day combined
  for all other endpoints." Resets at midnight Pacific Time. Invalid requests still cost at
  least 1. https://developers.google.com/youtube/v3/getting-started
- The split is new: "June 1, 2026 — The YouTube Data API is transitioning to a granular quota
  system … starting with `videos.insert` and `search.list`."
  https://developers.google.com/youtube/v3/revision_history
- Quota is per Google Cloud project, so with BYO credentials each self-hoster has their own.

**Worked example (one self-hoster, default quota):**

- Inserts only: 10,000 / 50 = **200 playlist-item inserts per day**, less any reads and less 50
  for each new playlist.
- Reading a 1,000-track playlist: 20 pages + 20 `videos.list` calls = 40 units.
- Writing a new 500-track playlist: 500 searches = **5 days** at 100/day; 500 inserts = 25,000
  units = 3 days. Search is the binding limit.
- Removing 100 tracks: 5,000 units, half a day's budget.
- Consequence: an output plugin must cache every resolved track → video ID mapping permanently,
  spread large syncs across days, and report "quota exhausted, resuming tomorrow" as a normal
  state, not an error.

### Quota increase

- Requires a compliance audit: "you must first complete an audit to show that your project is in
  compliance with the YouTube API Services Terms of Service."
  https://developers.google.com/youtube/v3/guides/quota_and_compliance_audits
- The form asks for organisation details, business model, public API client URL, privacy policy
  URL, screenshots, a demo account with full access, and a justification. `search.list` quota
  must be requested and justified separately. No processing time is stated.
  https://support.google.com/youtube/contact/yt_api_form
- Granted quota may be used "only for the approved use case". A project inactive for 90 days may
  have its quota reduced or removed.
  https://developers.google.com/youtube/terms/developer-policies
- Realistic for a hosted service with a website and privacy policy; not realistic for an
  individual self-hoster. Community reports of slow or unanswered requests exist but I found no
  recent, reliable figures **[unverified]**.

## 2. OAuth for a bring-your-own project

### Scopes

- Read: `https://www.googleapis.com/auth/youtube.readonly`.
- Write: `https://www.googleapis.com/auth/youtube` (or `youtube.force-ssl`).
- Google's sensitive-scope guide gives "deleting a YouTube video" as an example of a sensitive
  scope. The restricted-scope guide does not list YouTube scopes. The per-scope label is shown
  only in the Cloud Console "Data Access" page; secondary sources agree all three are
  **sensitive, not restricted** **[per-scope label unverified from primary docs]**.
  https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification

### User types and publishing status

Source for all of the below: https://support.google.com/cloud/answer/15549945 ("Manage App
Audience") and https://developers.google.com/identity/protocols/oauth2

| Mode | Who can authorise | Refresh token | Warning screen | Verification |
|---|---|---|---|---|
| **Personal** | Only the Google Account that created the project | No 7-day expiry | None | Not required |
| External, Testing | Up to 100 listed test users | **Expires 7 days after consent** | Test-user warning | Not required |
| External, In production, unverified | Anyone, until the cap | Normal | "Unverified app" screen | 100 new users over the project's lifetime; cap "cannot be reset or changed" |
| External, In production, verified | Anyone | Normal | None | Brand + sensitive-scope verification |

- **Personal mode** (quoted): "Personal mode apps do not require OAuth app verification, are not
  subject to the OAuth user cap or 7-day test user token expiration, and do not display the
  unverified app screen." It is "a one-time selection when configuring a new application" and
  cannot be switched to or from External. Other accounts get `client_user_mismatch`, "even if
  added as Owners or Editors". Set up at https://console.cloud.google.com/auth/overview/personal;
  client types offered include Web application and Desktop app.
  https://support.google.com/cloud/answer/15544987
- I found no announcement or date for Personal mode, and no report of it used with YouTube
  scopes or Brand Accounts. Works-in-practice for this plugin is **[unverified]** — test before
  speccing.
- **Testing**: "Authorizations by a test user will expire seven days from the time of consent."
  The only exemption is requesting solely name, email and profile scopes.
- **In production, unverified**: the 7-day expiry is tied to the Testing status only, so
  publishing does avoid it. But in October–November 2026 many forum posts report the "Publish
  app" button disabled for personal-use apps with "you must complete your configuration on the
  Branding page", with no Google answer. Treat this route as unreliable.
  https://discuss.google.dev/t/private-use-desktop-oauth-app-cannot-leave-testing-publish-app-disabled/406968
- Refresh tokens also die after six months unused, on user revocation, and beyond 100 live
  tokens per account per client.

### What the self-hoster sets up

1. A Google Cloud project in Personal mode (or External/Testing as a fallback, with weekly
   re-consent).
2. Enable "YouTube Data API v3".
3. An OAuth client (Web application) with the instance's redirect URI.
4. Paste client ID and secret into the plugin; authorise.

A household with several Google accounts needs one Personal project per account, or one
External/Testing project with the 7-day expiry.

## 3. Metadata and matching

- `playlistItems` gives `snippet.title`, `snippet.videoOwnerChannelTitle`,
  `snippet.videoOwnerChannelId`, `contentDetails.videoId`, `contentDetails.videoPublishedAt`.
  https://developers.google.com/youtube/v3/docs/playlistItems
- `videos` adds `contentDetails.duration` (ISO 8601), `snippet.description`, `snippet.tags`,
  `snippet.categoryId`, `topicDetails.topicCategories` (Wikipedia URLs),
  `contentDetails.licensedContent`, `contentDetails.regionRestriction`.
  https://developers.google.com/youtube/v3/docs/videos
- **No ISRC, artist, album or track-number field exists.** I searched the full `videos` and
  `playlistItems` resource pages; "isrc" does not occur.
- Art tracks usually have channel title "<Artist> - Topic" and a description beginning "Provided
  to YouTube by …" with album and release date in free text **[format unverified, by
  convention]**. Music videos and user uploads have free-form titles such as
  "Artist - Song (Official Video)".
- Search: `search.list` with `q`, `type=video` and `videoCategoryId` (10 is Music
  **[unverified on current docs]**). It searches all of YouTube, not the YouTube Music
  catalogue, and results carry no duration, so each search needs a follow-up `videos.list`
  (1 unit) to check duration.
- Searching an ISRC string in `q` is reported to return the matching art track sometimes
  **[unverified]**; worth a prototype because it would give exact matches.
- Expect lower match confidence than any other service: both directions are fuzzy
  title/artist/duration matching, and a wrong match may be a live version, cover or lyric video.

## 4. Unofficial route

### ytmusicapi (Python) — reference implementation, not usable on Bun

- Active: v1.12.4 released 2026-11-17, last push 2026-12-01, MIT.
  https://github.com/sigma67/ytmusicapi
- Playlists: `get_library_playlists`, `get_playlist`, `create_playlist`, `edit_playlist`,
  `delete_playlist`, `add_playlist_items`, `remove_playlist_items`, plus `get_liked_songs`,
  `get_library_songs`, `search` with a `songs` filter. Results include artists, album, duration
  and `videoType` (ATV = art track, OMV = official music video, UGC = user upload). No ISRC.
  https://ytmusicapi.readthedocs.io/en/stable/reference/playlists.html
- **OAuth is broken.** Issue #813, open since 2025-09-02: the YouTube Music web client rejects
  OAuth tokens. Maintainer, 2026-09-01: "We had a working solution with the TV auth and
  Google/YTMusic team likely intentionally went ahead and restricted it … I don't see any path
  forward here." The published docs still describe the OAuth flow; they are stale.
  https://github.com/sigma67/ytmusicapi/issues/813
- **Browser auth works**: the user copies request headers (Cookie and Authorization) from a
  logged-in music.youtube.com session. "These credentials remain valid as long as your YTMusic
  browser session is valid (about 2 years unless you log out)."
  https://ytmusicapi.readthedocs.io/en/stable/setup/browser.html
- Rate limits exist but are undocumented.

### youtubei.js (LuanRT/YouTube.js) — the TypeScript equivalent

- Active: v18.3.0 released 2026-10-23, last push 2026-12-02, MIT, 5.4k stars.
  https://github.com/LuanRT/YouTube.js
- Playlists (`PlaylistManager`): `create`, `delete`, `addVideos`, `removeVideos`, `moveVideo`,
  `setName`, `setDescription`, `addToLibrary`. Music client: `search`, `getLibrary`,
  `getPlaylist`, `getAlbum`, `getArtist`.
- Auth: cookies are "the recommended way". "Due to changes made by Google, OAuth2 authentication
  now only works with the TV Innertube client." https://ytjs.dev/guide/authentication
- Runtime: "runs on Node.js, Deno, and modern browsers"; needs `fetch`, `EventTarget`,
  `CustomEvent`. Bun is not listed; it has all three, so it should work **[unverified]**.
- Parser breakage on YouTube changes is routine (open issues show "X not found" parser errors).
- Other TypeScript ports (`youtube-music-ts-api`, `vladdenisov/ytmusic-api`) are stale.

### Terms of Service risk

- YouTube Terms of Service forbid accessing the service "using any automated means (such as
  robots, botnets or scrapers)" without written permission. https://www.youtube.com/t/terms
- Developer Policies: "You must not use undocumented APIs without express permission" and must
  not "use any technology other than YouTube API Services to access or retrieve API Data". A
  product that holds an official API project and also ships an InnerTube client puts that
  project at risk. https://developers.google.com/youtube/terms/developer-policies
- Developer Policies also forbid collecting or storing "users' YouTube login credentials"; a
  session cookie is a full-account credential (Gmail, Drive, everything), not a scoped token.
- Practical risk to a self-hoster is to their own Google account; I found no documented bans
  for playlist-only use **[unverified]**. For a hosted paid tier, storing users' Google session
  cookies is not defensible.

## 5. Terms and policies

Sources: https://developers.google.com/youtube/terms/api-services-terms-of-service (last updated
2026-11-06) and https://developers.google.com/youtube/terms/developer-policies

- **Copying playlists to other services:** nothing prohibits it. Google's own help page
  recommends "third-party tools like TuneMyMusic or Soundiiz" for transfers.
  https://support.google.com/youtubemusic/answer/14729358
- **Feature parity:** clients spanning several platforms "must not consistently present YouTube
  features in a detrimental way".
- **Credentials:** "you must not share or disclose your API Credentials to any other third party
  … or embed your API Credentials in open source projects." BYO credentials is therefore the
  only compliant model for open source. One API project per API client.
- **Storage:** authorised data may be kept "for no longer than 30 calendar days", then deleted or
  refreshed; delete within 30 days of revocation. A permanent track → video ID cache needs a
  periodic refresh to stay compliant.
- **Display:** link to the YouTube Terms of Service, publish a privacy policy referencing
  Google's, and show YouTube branding where YouTube content is displayed.
- **Write actions** must be "clearly initiated by the user"; a scheduled sync the user configured
  is arguably that **[interpretation, unverified]**.
- **Commercial use:** "Selling an API Client" is expressly permitted. Prohibited without written
  approval: to "sell YouTube API Services or access to any components" of them. A paid hosted
  sync service sits between these; the audit is where YouTube would rule on it.
- **Audits:** YouTube "may monitor, review and inspect your API Client(s) … at any time and
  without further notice". On request the developer must provide accounts giving access to all
  features. An audit is mandatory for any quota above default.
- **Hosted tier requirements:** one shared project, so OAuth verification of the sensitive
  scopes (homepage, privacy policy, verified domain, demo video), plus a compliance audit for
  quota — the default 10,000 units and 100 searches a day would be shared across all users.

## Side note: Data Portability API

Google's Data Portability API has scopes `dataportability.youtube.music` ("Your uploaded music
tracks and YouTube Music library") and `youtube.private_playlists` / `public_playlists` /
`unlisted_playlists`, all classed sensitive. It is an export-archive API, so at best an
input-only route to library songs; suitability for repeated sync is **[unverified]**.
https://developers.google.com/data-portability/user-guide/scopes

## Open questions to settle by prototype

1. Does Personal mode work with the `youtube` scope on a consumer account, and with a Brand
   Account channel?
2. Does `playlistItems.list?playlistId=LM` return Liked music?
3. Does `search.list?q=<ISRC>` return the art track reliably?
4. Does youtubei.js run on Bun?

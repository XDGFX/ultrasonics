# Tidal fixtures

Written by hand from the schemas in Tidal's published OpenAPI document,
<https://tidal-music.github.io/tidal-api-reference/tidal-api-oas.json>, `info.version`
`2026.12.04.1`, read on 2026-12-06. None came from a live account.

- `user-me.json`: a `Users_Single_Resource_Data_Document`.
- `artists.json`, `albums.json`, `tracks.json`, `videos.json`, `playlists.json`: resource objects
  (`Artists_Resource_Object` and so on), which the fake puts in `data` and `included`.
- `playlist-items.json`: each playlist's `Playlists_Items_Resource_Identifier`s, by playlist id, in
  `itemIndex` order. Track `3999` is in no fixture, so it reads as unavailable.
- `user-collection-tracks.json`: the user's favourite tracks as
  `UserCollectionTracks_Items_Resource_Identifier`s, in no particular order.

`tracks.json` is also the catalogue the fake searches. It answers `GET /searchResults` as the
document's `SearchResults_Multi_Resource_Data_Document`: one `searchResults` resource whose
`tracks` relationship holds the first page of matching track identifiers, most popular first.
Track `3007` is another release of Midnight City, with its own ISRC, ranked above `3001`.

The fake builds each answer's `links` (with `meta.nextCursor`) and `included` from these, as the
document's `Links` and `Top_Level_Included` describe.

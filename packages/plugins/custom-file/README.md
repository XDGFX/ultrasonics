# Custom file

Writes each playlist to a text file, one line per song, in a pattern you choose: a plain track
list, a CSV for a spreadsheet, or a list of Spotify IDs for another tool.

## Output

**folder** must already exist. In the app, give its full path on your computer. With Docker, mount
a folder of your own into the container and give its container path, as
[the install page](/install) shows for `/playlists`.

**file name** decides which file each playlist goes into:

- `{name}` becomes the playlist's name, so `{name}.txt` writes one file per playlist. Characters a
  file name can't hold, such as `/`, `:` and `?`, are removed.
- Without `{name}`, every playlist goes into the same file, one after another.
- It must end in `.txt`, `.csv`, `.tsv`, `.m3u`, `.m3u8`, `.md` or `.log`, and can't contain `/`
  or `\`.
- Playlists whose names differ only in case share a file.

**line pattern** gives each song one line. It can use these placeholders:

| placeholder | becomes |
|---|---|
| `{title}` | the song's title |
| `{artist}` | its first artist |
| `{artists}` | every artist, separated by commas |
| `{album}` | its album |
| `{date}` | its release date |
| `{isrc}` | its ISRC |
| `{location}` | its file path, for a song read from your own music files |
| `{id.<service>}` | its ID on a service, such as `{id.spotify}` or `{id.deezer}` |

Write `{{` or `}}` for a literal brace. A song missing a field the pattern uses is left out and
counted as unmatched, so `{isrc}` writes only the songs that have one.

**existing files** are either overwritten (the default) or appended to:

- Overwriting replaces the whole file on every run. If a write is interrupted, the old file is left
  as it was.
- Appending adds the new lines to the end without checking what's already there, so songs already
  in the file are written again.

## Limits

- These playlists are skipped:
  - an empty playlist;
  - one where no song has every field the pattern uses;
  - one whose name is only characters a file name can't hold.
- If the folder is missing, nothing is written and the run fails.

## Coming from v1

An applet that used v1's `custom file` output is imported with its folder, file name, pattern and
existing-files choice. v1's playlist name setting becomes the file name. A value v2 refuses, such
as a file name that doesn't end in one of the extensions above, is kept as you wrote it and flagged
in the import report, so you can fix it in the form. The folder is a path inside v1's container, so
in the app, change it to the folder's full path on your computer.

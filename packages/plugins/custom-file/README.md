# Custom file

This plugin writes each playlist to a text file, one line per song, in a pattern you choose. That
might be a plain track list, a CSV for a spreadsheet, or a list of Spotify IDs for another tool.

## Output

**The folder** is a path inside the container, and it must already exist. Mount a folder of your own
into the container and give its container path, as [the install page](/install) shows for
`/playlists`.

**The file name** decides which file each playlist goes into:

- `{name}` becomes the playlist's name, so `{name}.txt` writes one file per playlist. Characters a
  file name can't hold, such as `/`, `:` and `?`, are removed from the name first.
- Without `{name}`, every playlist goes into the same file, one after another.
- The name must end in `.txt`, `.csv`, `.tsv`, `.m3u`, `.m3u8`, `.md` or `.log`, and can't contain
  `/` or `\`, so a mistyped setting can't overwrite anything else in the folder.
- Two playlists whose names differ only in case go into one file.

**The line pattern** gives each song one line, and it can use these placeholders:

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

Write `{{` or `}}` for a literal brace. A song that lacks a field the pattern uses is left out of
the file and counted as unmatched, so `{isrc}` writes only the songs that have one.

**Existing files** are either overwritten (the default) or appended to. Overwriting replaces a file
whole on every run, and if a write is interrupted, the old file is left as it was. Appending adds
the new lines at the end without checking which songs the file already holds, so a song that's
already in it gets written again.

## Limits

An empty playlist is skipped, and so is one where no song has every field the pattern uses, or one
whose name is nothing but characters a file name can't hold. If the folder is missing, nothing is
written and the run fails.

## Coming from v1

An applet that used v1's `custom file` output is imported with its folder, file name, pattern and
existing-files choice. v1 named the file with its playlist name setting, and that becomes the file
name here. A value v2 refuses, such as a file name that doesn't end in one of the extensions above,
is kept as you wrote it and flagged in the import report, so you can fix it in the form.

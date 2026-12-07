# Log tracks

This plugin writes nothing. Instead it lists each playlist's songs in the run's log, so you can see
what an applet would send before you point it at a real output.

## Output

For each playlist, the log shows its name and how many songs it holds, then one line per song: its
position, artists and title, then its album, its ID on each service, its ISRC and its file path,
where the song has them.

Use it as a dry run. Build the applet with this output, run it by hand, and read the run's log. When
the songs look right, change the output to the one you want.

## Limits

A run logs at most 500 song lines across all its playlists, so a long playlist can't push the run's
errors out of its log. If it hits
that limit, it notes how many lines it left out. An empty
playlist is reported as skipped.

## Coming from v1

An applet that used v1's `log tracks` is imported as it was. Neither version has any settings.

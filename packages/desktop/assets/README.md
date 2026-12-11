# Desktop assets

The Mac app's icons, drawn from the ADR-0027 mark (`packages/web/public/mark.svg`) by
`bun packages/desktop/scripts/mac-icons.ts`, run on macOS from the repository root:

- `ultrasonics.icns`: the app's icon, in Finder and the alert;
- `menu-bar-icon.png` and `menu-bar-icon@2x.png`: the menu bar's template image, the mark's white
  face in black on clear, at 16 and 32 px.

Run it again only when the mark changes, and commit what it writes.

The Mac disk image's background, `dmg-background.png` and `dmg-background@2x.png`, are screenshots of
`dmg-background.html` at 1x and 2x: its comment says how. `app-bundle.ts` joins them into one TIFF,
and `scripts/dmg-settings.py` puts the two icons where the picture expects them. Over a background,
Finder draws the icons' names in black whatever the appearance, so on this dark picture they all but
vanish: the picture's own line, "drag ultrasonics onto Applications", names both instead. The layout
has no setting for that colour, and its stored background colour doesn't change it (tried `#111`).

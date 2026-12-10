# Desktop assets

The Mac app's icons, drawn from the ADR-0027 mark (`packages/web/public/mark.svg`) by
`bun packages/desktop/scripts/mac-icons.ts`, run on macOS from the repository root:

- `ultrasonics.icns`: the app's icon, in Finder and the alert;
- `menu-bar-icon.png` and `menu-bar-icon@2x.png`: the menu bar's template image, the mark's white
  face in black on clear, at 16 and 32 px.

Run it again only when the mark changes, and commit what it writes.

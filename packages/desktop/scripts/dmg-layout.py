# Removes the background's bookmarks from a disk image's .DS_Store, leaving its alias, which
# app-bundle.ts runs on the mounted image after dmgbuild. dmgbuild's bookmark names where it built
# the image, which is nowhere once mounted, and Finder on macOS 26 trusts it over the alias, so it
# draws no background (tested: with the bookmark, none; without it, the picture).
#   python3 dmg-layout.py <mounted volume>
import os
import sys

from ds_store import DSStore, store

# Not read, only removed: Finder's own `pBB0` doesn't parse as the bookmark this codec expects.
store.codecs.pop(b"pBB0", None)

with DSStore.open(os.path.join(sys.argv[1], ".DS_Store"), "r+") as layout:
    for code in (b"pBBk", b"pBB0"):
        try:
            del layout["."][code]
        except KeyError:
            pass
    if "backgroundImageAlias" not in layout["."]["icvp"]:
        sys.exit("The layout has no background alias")

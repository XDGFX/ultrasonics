# dmgbuild's settings for the disk image (app-bundle.ts runs it): the app beside a link to
# Applications, over dmg-background.html's picture. Icon centres match the picture's.
app = defines["app"]  # noqa: F821, dmgbuild supplies `defines`

format = "UDRW"
files = [app]
symlinks = {"Applications": "/Applications"}
icon_locations = {
	"ultrasonics.app": (170, 195),
	"Applications": (490, 195),
	# The two hidden items, which only someone showing hidden files sees: side by side just below
	# the window, under the picture's hidden track. Kept near the middle: nearer an edge, a name
	# widens the window and pushes every icon off its mark (tried). Unplaced, Finder puts
	# .fseventsd, which macOS adds on mounting, wherever it likes.
	".fseventsd": (250, 540),
	".background.tiff": (410, 540),
}
# No hide_extensions: hiding it sets Finder information on the bundle, which `codesign --strict`
# rejects. Finder hides `.app` anyway unless someone has it show every extension.
background = defines["background"]  # noqa: F821
# The picture's 400 pt plus macOS 26's 32 pt title bar, which Finder counts in the window's size.
window_rect = ((200, 120), (660, 432))
default_view = "icon-view"
icon_size = 128
text_size = 12
show_status_bar = False
show_tab_view = False
show_toolbar = False
show_pathbar = False
show_sidebar = False

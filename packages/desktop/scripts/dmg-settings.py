# dmgbuild's settings for the disk image (app-bundle.ts runs it): the app beside a link to
# Applications, over dmg-background.html's picture. Icon centres match the picture's.
app = defines["app"]  # noqa: F821, dmgbuild supplies `defines`

format = "UDRW"
files = [app]
symlinks = {"Applications": "/Applications"}
icon_locations = {
	"ultrasonics.app": (170, 195),
	"Applications": (490, 195),
	# The hidden picture file, which only someone showing hidden files sees, below the window and
	# under the picture's hidden track. Centred: nearer an edge, its name widens the window and
	# pushes every icon off its mark (tried).
	".background.tiff": (330, 690),
}
# "ultrasonics", as the picture says, even where Finder shows every extension.
hide_extensions = ["ultrasonics.app"]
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

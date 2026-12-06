#!/usr/bin/env python3

"""
app
Main ultrasonics entrypoint. Run this to start ultrasonics.

XDGFX, 2020
"""

import os

from ultrasonics import database, logs, notice, plugins, scheduler, webapp

# Existing databases store this string, so changing it logs a version mismatch at every start.
_ultrasonics = {
    "version": "1.0.0-rc.1",
    "config_dir": os.path.join(os.path.dirname(__file__), "config")
}

# `database.connect()` imports this file again as `app`; only the first run logs the notice.
if __name__ == "__main__":
    logs.create_log("ultrasonics.app").warning(notice.log_line())

database.Core().connect()
plugins.plugin_gather()
scheduler.scheduler_start()
webapp.server_start()

#!/usr/bin/env python3

"""
notice
The notice that the `latest` image tag is moving to ultrasonics 2, shown on the home page and
logged at every start.

XDGFX, 2026
"""

from markupsafe import Markup, escape

READ_MORE_URL = "https://github.com/XDGFX/ultrasonics/releases/tag/v1.1.1"

STAY_ON_V1_IMAGE = "ghcr.io/xdgfx/ultrasonics:1"

# Shared by the log and the home page banner, so the two cannot drift apart.
TEXT = (
    "ultrasonics 2 is coming, and the `latest` image tag will move to it. "
    "Version 2 will not start until you add two settings to your compose file. "
    "It then brings your applets across switched off, and you will need to reconnect each service. "
    f"To stay on version 1, change your image to `{STAY_ON_V1_IMAGE}`."
)


def log_line():
    """
    The notice as one plain line, with its link written out.
    """
    return f"{TEXT} Read more: {READ_MORE_URL}"


def html():
    """
    The notice for the home page: escaped, with each `quoted` part set as code, and its link.
    """
    parts = str(escape(TEXT)).split("`")
    text = "".join(f"<code>{part}</code>" if i % 2 else part for i, part in enumerate(parts))
    return Markup(f'{text} <a href="{escape(READ_MORE_URL)}">Read more</a>')

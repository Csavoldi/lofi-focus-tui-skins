"""Decode Winamp skin artwork for the TUI skin-art visualizer.

Turns a ``.wsz`` into a flat top-down RGB frame the Rust client renders with
half-block glyphs: the main window bitmap with ``posBar.bmp`` pasted on, the
detected title-band rectangle, thumb-track coordinates, and the viscolor
spectrum gradient (bottom-to-top, matching ``SkinColors.spectrum`` order).
"""

from __future__ import annotations

import base64
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image

# Classic Winamp skins carry their position bar just below the title area;
# 53% of the artwork height matches that layout (VADER1: row 62 of 116).
POSBAR_Y_FRACTION = 0.53
# Thumb geometry inside the posBar strip: 3px wide, travelling between 4px
# insets — matches the reference winamp_sine.wsz render.
THUMB_WIDTH = 3
THUMB_INSET = 4


def _open_member(archive: zipfile.ZipFile, wanted: str) -> Image.Image | None:
    """Case-insensitively open a zip member as an RGB image."""
    lowered = wanted.lower()
    for name in archive.namelist():
        if name.lower() == lowered:
            with archive.open(name) as handle:
                return Image.open(handle).convert("RGB")
    return None


def detect_title_band(art: Image.Image) -> dict[str, int] | None:
    """Largest dense region of one dominant colour in the top 60% of rows.

    Winamp title bands are solid-colour strips; finding them lets the TUI
    overlay the scrolling track title where the skin draws it. Returns None
    when no colour dominates (photo-style artwork).
    """
    width, height = art.size
    crop = art.crop((0, 0, width, max(1, int(height * 0.6))))
    top = np.asarray(crop)
    if top.size == 0:
        return None
    colours, counts = np.unique(top.reshape(-1, 3), axis=0, return_counts=True)
    # Title bands are coloured strips; require some chroma so the usual
    # black/grey background (which dominates any skin) is not mistaken
    # for one.
    chroma = colours.max(axis=1).astype(int) - colours.min(axis=1).astype(int)
    candidates = np.flatnonzero((chroma > 40) & (counts >= max(24, width * 2)))
    if candidates.size == 0:
        return None
    best = int(candidates[int(counts[candidates].argmax())])
    mask = np.all(top == colours[best], axis=-1)
    rows = np.flatnonzero(mask.mean(axis=1) > 0.5)
    if rows.size == 0:
        return None
    band = mask[rows.min() : rows.max() + 1]
    cols = np.flatnonzero(band.mean(axis=0) > 0.5)
    if cols.size == 0:
        return None
    x0, x1 = int(cols.min()), int(cols.max())
    y0, y1 = int(rows.min()), int(rows.max())
    if x1 - x0 + 1 < 20 or y1 - y0 + 1 < 4:
        return None
    return {"x": x0, "y": y0, "width": x1 - x0 + 1, "height": y1 - y0 + 1}


def load_skin_art(wsz_path: Path) -> dict[str, object] | None:
    """Decode artwork from a .wsz; None when the skin carries no main bitmap."""
    with zipfile.ZipFile(wsz_path) as archive:
        art = _open_member(archive, "main.bmp")
        if art is None:
            return None
        width, height = art.size
        # Detect the title band before pasting posBar: the strip's dark grey
        # can dominate the crop and mask the real band.
        title_band = detect_title_band(art)
        posbar = _open_member(archive, "posbar.bmp")
        thumb_track: dict[str, int] | None = None
        if posbar is not None:
            paste_y = min(
                max(0, int(height * POSBAR_Y_FRACTION)),
                max(0, height - posbar.height),
            )
            art.paste(posbar, (0, paste_y))
            thumb_track = {
                "y": paste_y + 1,
                "x0": THUMB_INSET,
                "x1": max(THUMB_INSET, width - 14),
            }
        pixels = base64.b64encode(np.asarray(art).tobytes()).decode("ascii")
        return {
            "width": width,
            "height": height,
            "rgb": pixels,
            "title_band": title_band,
            "thumb_track": thumb_track,
        }

#!/usr/bin/env python3
"""Utilitaires partagés pour générer proprement les icônes Android sans verrou Windows."""
from __future__ import annotations

import os
import time
from pathlib import Path

from PIL import Image, ImageDraw

MIPMAP_DENSITIES = {
    "ldpi": (36, 81),
    "mdpi": (48, 108),
    "hdpi": (72, 162),
    "xhdpi": (96, 216),
    "xxhdpi": (144, 324),
    "xxxhdpi": (192, 432),
}


def save_png(img: Image.Image, path: Path) -> None:
    """Écrit un PNG de manière atomique avec nouvelles tentatives sous Windows."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    img.save(tmp_path, "PNG")
    for attempt in range(6):
        try:
            os.replace(tmp_path, path)
            return
        except (OSError, PermissionError):
            if attempt == 5:
                raise
            time.sleep(0.3)


def fit_center(canvas: Image.Image, logo: Image.Image, scale: float) -> Image.Image:
    w, h = logo.size
    max_side = int(min(canvas.size) * scale)
    ratio = max_side / max(w, h)
    nw, nh = max(1, int(w * ratio)), max(1, int(h * ratio))
    resized = logo.resize((nw, nh), Image.Resampling.LANCZOS)
    x = (canvas.size[0] - nw) // 2
    y = (canvas.size[1] - nh) // 2
    canvas.paste(resized, (x, y), resized)
    return canvas


def generate_android_mipmaps(
    res_dir: Path,
    logo: Image.Image,
    *,
    foreground_scale: float = 0.66,
    legacy_scale: float = 0.84,
) -> None:
    """Génère tous les mipmap-* Android (ic_launcher, round, foreground, background)."""
    for density, (legacy_size, adaptive_size) in MIPMAP_DENSITIES.items():
        mdir = res_dir / f"mipmap-{density}"
        mdir.mkdir(parents=True, exist_ok=True)

        # Legacy square launcher on white background
        legacy = Image.new("RGBA", (legacy_size, legacy_size), (255, 255, 255, 255))
        fit_center(legacy, logo, legacy_scale)
        save_png(legacy, mdir / "ic_launcher.png")

        # Legacy round launcher (circular mask on white background)
        mask = Image.new("L", (legacy_size, legacy_size), 0)
        ImageDraw.Draw(mask).ellipse((0, 0, legacy_size - 1, legacy_size - 1), fill=255)
        round_img = Image.new("RGBA", (legacy_size, legacy_size), (0, 0, 0, 0))
        round_img.paste(legacy, (0, 0), mask)
        save_png(round_img, mdir / "ic_launcher_round.png")

        # Adaptive foreground (transparent canvas, safe-zone centered)
        fg = Image.new("RGBA", (adaptive_size, adaptive_size), (0, 0, 0, 0))
        fit_center(fg, logo, foreground_scale)
        save_png(fg, mdir / "ic_launcher_foreground.png")

        # Adaptive background (pure white #ffffff)
        bg = Image.new("RGBA", (adaptive_size, adaptive_size), (255, 255, 255, 255))
        save_png(bg, mdir / "ic_launcher_background.png")


def generate_ios_assets(
    ios_assets_dir: Path,
    logo: Image.Image,
    *,
    icon_scale: float = 0.84,
    icon_bg: tuple[int, int, int, int] = (255, 255, 255, 255),
    splash_img: Image.Image | None = None,
) -> None:
    """Génère AppIcon-512@2x.png (1024x1024 RGB sans transparence) et Splash.imageset pour Xcode."""
    if not ios_assets_dir.is_dir():
        return

    appicon_dir = ios_assets_dir / "AppIcon.appiconset"
    appicon_dir.mkdir(parents=True, exist_ok=True)
    # Apple exige un PNG 1024x1024 strictement opaque (sans canal alpha)
    ios_icon_rgba = Image.new("RGBA", (1024, 1024), icon_bg)
    fit_center(ios_icon_rgba, logo, icon_scale)
    ios_icon_rgb = ios_icon_rgba.convert("RGB")
    save_png(ios_icon_rgb, appicon_dir / "AppIcon-512@2x.png")

    if splash_img is not None:
        splash_dir = ios_assets_dir / "Splash.imageset"
        splash_dir.mkdir(parents=True, exist_ok=True)
        splash_rgb = splash_img.convert("RGB") if splash_img.mode != "RGB" else splash_img
        for name in ("splash-2732x2732.png", "splash-2732x2732-1.png", "splash-2732x2732-2.png"):
            save_png(splash_rgb, splash_dir / name)


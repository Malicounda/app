#!/usr/bin/env python3
"""Prépare icon/splash Alerte à partir de client/public/Eaux et Forets logo/apple-touch-icon-120x120.png."""
from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image

from apk_icon_utils import fit_center, generate_android_mipmaps, generate_ios_assets, save_png

ROOT = Path(__file__).resolve().parents[1]
SRC_CANDIDATES = [
    ROOT / "client" / "public" / "Eaux et Forets logo" / "apple-touch-icon-120x120.png",
    ROOT / "icons" / "icon-512.webp",
    ROOT / "icons" / "icon-256.webp",
]
OUT_ICON = ROOT / "assets" / "icon.png"
OUT_SPLASH = ROOT / "assets" / "splash.png"
OUT_PUBLIC_LOGO = ROOT / "client" / "public" / "logo_forets.png"
ANDROID_RES = ROOT / "android" / "app" / "src" / "main" / "res"
IOS_ASSETS = ROOT / "ios" / "App" / "App" / "Assets.xcassets"
OUT_SPLASH_LOGO = ANDROID_RES / "drawable-nodpi" / "splash_logo.png"

WHITE_BG = (255, 255, 255, 255)


def load_source() -> Image.Image:
    for p in SRC_CANDIDATES:
        if p.is_file():
            return Image.open(p).convert("RGBA")
    raise FileNotFoundError("Aucune source logo trouvée pour EF Alerte")


def main() -> None:
    logo = load_source()
    mipmaps_only = "--mipmaps-only" in sys.argv

    if not mipmaps_only:
        # Icône adaptive (1024) — fond transparent sur fond blanc (#FFFFFF), sans cadre vert
        icon_canvas = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
        fit_center(icon_canvas, logo, 0.80)
        save_png(icon_canvas, OUT_ICON)

        # Splash neutralisé (fond blanc pur, sans écran vert)
        splash = Image.new("RGBA", (2732, 2732), WHITE_BG)
        save_png(splash, OUT_SPLASH)

        # Logo in-app (fond transparent)
        public_logo = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
        fit_center(public_logo, logo, 0.90)
        save_png(public_logo, OUT_PUBLIC_LOGO)

        splash_logo = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
        fit_center(splash_logo, logo, 0.88)
        save_png(splash_logo, OUT_SPLASH_LOGO)

    # Toujours régénérer tous les mipmap-* Android de manière atomique
    generate_android_mipmaps(ANDROID_RES, logo, foreground_scale=0.66, legacy_scale=0.80)

    # Générer aussi les assets iOS (AppIcon 1024x1024 opaque + Splash blanc)
    ios_splash = Image.new("RGBA", (2732, 2732), WHITE_BG)
    generate_ios_assets(IOS_ASSETS, logo, icon_scale=0.82, splash_img=ios_splash)

    print("OK:", OUT_ICON, OUT_SPLASH, OUT_PUBLIC_LOGO, OUT_SPLASH_LOGO)


if __name__ == "__main__":
    main()

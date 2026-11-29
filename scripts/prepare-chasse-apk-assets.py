#!/usr/bin/env python3
"""Prépare icon/splash Chasse : logo chasse, splash sur vert #114b26."""
from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image

from apk_icon_utils import fit_center, generate_android_mipmaps, generate_ios_assets, save_png

ROOT = Path(__file__).resolve().parents[1]
SRC_CANDIDATES = [
    ROOT / "Chasse_image_icone" / "android-chrome-512x512.png",
]
OUT_ICON = ROOT / "assets" / "icon.png"
OUT_SPLASH = ROOT / "assets" / "splash.png"
OUT_PUBLIC_LOGO = ROOT / "client" / "public" / "logo_chasse.png"
ANDROID_RES = ROOT / "android" / "app" / "src" / "main" / "res"
IOS_ASSETS = ROOT / "ios" / "App" / "App" / "Assets.xcassets"
OUT_SPLASH_LOGO = ANDROID_RES / "drawable-nodpi" / "splash_logo.png"

BRAND_GREEN = (17, 75, 38, 255)  # #114b26


def load_source() -> Image.Image:
    from PIL import ImageDraw

    for p in SRC_CANDIDATES:
        if p.is_file():
            img = Image.open(p).convert("RGBA")
            # Recadrer exactement sur le cercle de la cible (supprime les marges blanches)
            cropped = img.crop((16, 24, 496, 499))
            side = max(cropped.size)
            square = cropped.resize((side, side), Image.Resampling.LANCZOS)
            # Masque circulaire net pour éliminer les lignes grises extérieures
            mask_hi = Image.new("L", (side * 4, side * 4), 0)
            ImageDraw.Draw(mask_hi).ellipse((0, 0, side * 4 - 1, side * 4 - 1), fill=255)
            mask = mask_hi.resize((side, side), Image.Resampling.LANCZOS)
            square.putalpha(mask)
            return square
    raise FileNotFoundError("Aucune source logo trouvée")


def main() -> None:
    logo = load_source()
    mipmaps_only = "--mipmaps-only" in sys.argv

    if not mipmaps_only:
        # Icône adaptive (1024) — fond blanc plein bord (sans cadre vert)
        icon_canvas = Image.new("RGBA", (1024, 1024), (255, 255, 255, 255))
        fit_center(icon_canvas, logo, 0.92)
        save_png(icon_canvas, OUT_ICON)

        # Splash neutralisé (fond blanc pur, sans écran vert)
        splash = Image.new("RGBA", (2732, 2732), (255, 255, 255, 255))
        save_png(splash, OUT_SPLASH)

        # Logo in-app (fond transparent)
        public_logo = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
        fit_center(public_logo, logo, 0.94)
        save_png(public_logo, OUT_PUBLIC_LOGO)

        splash_logo = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
        fit_center(splash_logo, logo, 0.92)
        save_png(splash_logo, OUT_SPLASH_LOGO)

    # Toujours régénérer tous les mipmap-* Android (occupe quasi tout l'espace visible)
    generate_android_mipmaps(ANDROID_RES, logo, foreground_scale=0.84, legacy_scale=0.96)

    # Générer aussi les assets iOS (AppIcon 1024x1024 opaque + Splash)
    ios_splash = Image.new("RGBA", (2732, 2732), (255, 255, 255, 255))
    generate_ios_assets(IOS_ASSETS, logo, icon_scale=0.90, splash_img=ios_splash)

    print("OK:", OUT_ICON, OUT_SPLASH, OUT_PUBLIC_LOGO, OUT_SPLASH_LOGO)


if __name__ == "__main__":
    main()

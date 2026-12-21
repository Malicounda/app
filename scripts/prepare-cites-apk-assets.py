#!/usr/bin/env python3
"""Prépare l'icône adaptative et le splash screen dédiés pour SN e-CITES (com.eforets.cites)."""
from __future__ import annotations

import math
import sys
from pathlib import Path

from PIL import Image, ImageDraw

from apk_icon_utils import fit_center, generate_android_mipmaps, generate_ios_assets, save_png

ROOT = Path(__file__).resolve().parents[1]
OUT_ICON = ROOT / "assets" / "icon.png"
OUT_SPLASH = ROOT / "assets" / "splash.png"
OUT_PUBLIC_LOGO = ROOT / "client" / "public" / "logo_cites.png"
ANDROID_RES = ROOT / "android" / "app" / "src" / "main" / "res"
IOS_ASSETS = ROOT / "ios" / "App" / "App" / "Assets.xcassets"
OUT_SPLASH_LOGO = ANDROID_RES / "drawable-nodpi" / "splash_logo.png"


def build_cites_emblem(size: int = 1024) -> Image.Image:
    """Dessine un emblème vectoriel net SN e-CITES (teal/émeraude + globe + ruban Sénégal)."""
    scale = 2
    s = size * scale
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    cx, cy = s // 2, s // 2
    r_outer = int(s * 0.45)

    # Disque de fond teal profond + anneau émeraude net
    draw.ellipse((cx - r_outer, cy - r_outer, cx + r_outer, cy + r_outer), fill=(15, 118, 110, 255))
    r_inner = int(s * 0.41)
    draw.ellipse((cx - r_inner, cy - r_inner, cx + r_inner, cy + r_inner), fill=(17, 94, 89, 255))

    # Anneau lumineux fin
    draw.ellipse(
        (cx - r_inner, cy - r_inner, cx + r_inner, cy + r_inner),
        outline=(94, 234, 212, 220),
        width=int(s * 0.012),
    )

    # Globe CITES stylisé au centre supérieur
    gr = int(s * 0.21)
    gcy = int(cy - s * 0.05)
    gw = int(s * 0.014)
    white = (255, 255, 255, 248)
    mint = (167, 243, 208, 225)

    draw.ellipse((cx - gr, gcy - gr, cx + gr, gcy + gr), outline=white, width=gw)
    # Méridiens
    draw.ellipse((cx - int(gr * 0.52), gcy - gr, cx + int(gr * 0.52), gcy + gr), outline=mint, width=int(gw * 0.85))
    draw.line((cx, gcy - gr, cx, gcy + gr), fill=mint, width=int(gw * 0.85))
    # Parallèles
    draw.line((cx - gr, gcy, cx + gr, gcy), fill=white, width=int(gw * 0.9))
    for frac in (-0.48, 0.48):
        dy = int(gr * frac)
        half_w = int(math.sqrt(max(0, gr * gr - dy * dy)))
        draw.line((cx - half_w, gcy + dy, cx + half_w, gcy + dy), fill=mint, width=int(gw * 0.78))

    # Sceau de validation vert émeraude en bas à droite du globe
    br = int(s * 0.092)
    bx = cx + int(gr * 0.76)
    by = gcy + int(gr * 0.70)
    draw.ellipse((bx - br - 8, by - br - 8, bx + br + 8, by + br + 8), fill=(17, 94, 89, 255))
    draw.ellipse((bx - br, by - br, bx + br, by + br), fill=(16, 185, 129, 255))
    # Coche blanche nette
    p1 = (bx - int(br * 0.42), by + int(br * 0.02))
    p2 = (bx - int(br * 0.10), by + int(br * 0.34))
    p3 = (bx + int(br * 0.44), by - int(br * 0.30))
    draw.line([p1, p2, p3], fill=white, width=int(s * 0.018), joint="curve")

    # Ruban tricolore Sénégal discret en bas du médaillon
    bar_w = int(s * 0.36)
    bar_h = int(s * 0.028)
    bar_y = int(cy + s * 0.255)
    bar_x0 = cx - bar_w // 2
    seg = bar_w // 3
    draw.rounded_rectangle((bar_x0, bar_y, bar_x0 + seg + 6, bar_y + bar_h), radius=bar_h // 2, fill=(0, 133, 63, 255))
    draw.rectangle((bar_x0 + seg, bar_y, bar_x0 + 2 * seg, bar_y + bar_h), fill=(253, 239, 66, 255))
    draw.rounded_rectangle(
        (bar_x0 + 2 * seg - 6, bar_y, bar_x0 + bar_w, bar_y + bar_h),
        radius=bar_h // 2,
        fill=(227, 27, 35, 255),
    )

    return img.resize((size, size), Image.Resampling.LANCZOS)


def main() -> None:
    logo = build_cites_emblem(1024)
    mipmaps_only = "--mipmaps-only" in sys.argv

    if not mipmaps_only:
        icon_canvas = Image.new("RGBA", (1024, 1024), (255, 255, 255, 255))
        fit_center(icon_canvas, logo, 0.90)
        save_png(icon_canvas, OUT_ICON)

        splash = Image.new("RGBA", (2732, 2732), (255, 255, 255, 255))
        save_png(splash, OUT_SPLASH)

        public_logo = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
        fit_center(public_logo, logo, 0.94)
        save_png(public_logo, OUT_PUBLIC_LOGO)

        splash_logo = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
        fit_center(splash_logo, logo, 0.92)
        save_png(splash_logo, OUT_SPLASH_LOGO)

    generate_android_mipmaps(ANDROID_RES, logo, foreground_scale=0.84, legacy_scale=0.96)

    ios_splash = Image.new("RGBA", (2732, 2732), (255, 255, 255, 255))
    generate_ios_assets(IOS_ASSETS, logo, icon_scale=0.90, splash_img=ios_splash)

    print("OK:", OUT_ICON, OUT_SPLASH, OUT_PUBLIC_LOGO, OUT_SPLASH_LOGO)


if __name__ == "__main__":
    main()

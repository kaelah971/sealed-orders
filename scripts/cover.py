"""Generate docs/cover.png — 1600x900 (16:9) submission cover.

Run: python scripts/cover.py
"""
from __future__ import annotations

import math
import os

from PIL import Image, ImageDraw, ImageFilter, ImageFont

W, H = 1600, 900
S = 2  # supersample
BG = (10, 12, 15)
GOLD = (201, 162, 39)
WHITE = (232, 234, 237)
MUTED = (150, 159, 170)
DIM = (108, 117, 128)
LINE = (38, 43, 51)

F = "C:/Windows/Fonts/"
DISPLAY = F + "SegUIVar.ttf"
MONO = F + "consola.ttf"
MONOB = F + "consolab.ttf"


def font(size: int, weight: str | None = None) -> ImageFont.FreeTypeFont:
    f = ImageFont.truetype(DISPLAY, size * S)
    if weight:
        try:
            f.set_variation_by_name(weight)
        except Exception:
            pass
    return f


def tracked(draw: ImageDraw.ImageDraw, xy, text: str, fnt, fill, tracking: int):
    x, y = xy
    for ch in text:
        draw.text((x, y), ch, font=fnt, fill=fill)
        x += draw.textlength(ch, font=fnt) + tracking * S


def background() -> Image.Image:
    img = Image.new("RGB", (W * S, H * S), BG)
    d = ImageDraw.Draw(img)
    # vertical gradient
    for y in range(H * S):
        t = y / (H * S)
        c = tuple(int(a + (b - a) * t) for a, b in zip(BG, (18, 22, 28)))
        d.line([(0, y), (W * S, y)], fill=c)
    # gold glow behind the seal
    glow = Image.new("L", (W * S, H * S), 0)
    gd = ImageDraw.Draw(glow)
    cx, cy, r = int(1215 * S), int(420 * S), int(430 * S)
    for i in range(60, 0, -1):
        rr = int(r * i / 60)
        gd.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=int(26 * (1 - i / 60) ** 1.4))
    glow = glow.filter(ImageFilter.GaussianBlur(60 * S))
    img = Image.composite(Image.new("RGB", img.size, (58, 45, 12)), img, glow)
    # dot grid
    d = ImageDraw.Draw(img)
    for x in range(0, W * S, 32 * S):
        for y in range(0, H * S, 32 * S):
            if x > 960 * S:
                d.point((x, y), fill=(30, 34, 40))
    return img


def seal(img: Image.Image):
    d = ImageDraw.Draw(img, "RGBA")
    cx, cy = 1215 * S, 415 * S
    # faint filled disc
    d.ellipse([cx - 300 * S, cy - 300 * S, cx + 300 * S, cy + 300 * S], fill=(201, 162, 39, 8))
    # outer dashed ring
    R = 268 * S
    for i in range(72):
        a0 = i * 5
        if i % 2:
            d.arc([cx - R, cy - R, cx + R, cy + R], a0, a0 + 4.2, fill=(201, 162, 39, 120), width=2 * S)
    # solid rings
    for R, alpha, wd in ((222, 70, 2), (150, 150, 3)):
        d.ellipse([cx - R * S, cy - R * S, cx + R * S, cy + R * S], outline=(201, 162, 39, alpha), width=wd * S)
    # diamond
    rr = 118 * S
    d.polygon([(cx, cy - rr), (cx + rr, cy), (cx, cy + rr), (cx - rr, cy)], outline=(201, 162, 39, 235), width=4 * S)
    inner = 74 * S
    d.polygon([(cx, cy - inner), (cx + inner, cy), (cx, cy + inner), (cx - inner, cy)], fill=(201, 162, 39, 235))
    # keyhole cut into the diamond
    d.ellipse([cx - 13 * S, cy - 30 * S, cx + 13 * S, cy - 4 * S], fill=(10, 12, 15, 255))
    d.polygon([(cx - 9 * S, cy - 12 * S), (cx + 9 * S, cy - 12 * S), (cx + 5 * S, cy + 28 * S), (cx - 5 * S, cy + 28 * S)], fill=(10, 12, 15, 255))
    # ticks
    for i in range(24):
        a = math.radians(i * 15)
        x1, y1 = cx + math.cos(a) * 196 * S, cy + math.sin(a) * 196 * S
        x2, y2 = cx + math.cos(a) * 210 * S, cy + math.sin(a) * 210 * S
        d.line([x1, y1, x2, y2], fill=(201, 162, 39, 90), width=2 * S)


def chip(d: ImageDraw.ImageDraw, x, y, text, fnt):
    pad_x, pad_y = 20 * S, 13 * S
    w = d.textlength(text, font=fnt) + pad_x * 2
    h = 48 * S
    d.rounded_rectangle([x, y, x + w, y + h], radius=24 * S, outline=(60, 52, 30), width=2 * S, fill=(24, 22, 14))
    d.text((x + pad_x, y + pad_y), text, font=fnt, fill=(214, 186, 96))
    return w


def main():
    img = background()
    seal(img)
    d = ImageDraw.Draw(img, "RGBA")

    x = 96 * S
    # eyebrow
    d.line([x, 118 * S, x + 46 * S, 118 * S], fill=GOLD, width=3 * S)
    tracked(d, (x + 64 * S, 100 * S), "QORECHAIN DEVELOPER FEST  ·  BUILD BEFORE Q-DAY", font(15, "Semibold"), (198, 170, 90), 3)
    tracked(d, (x + 64 * S, 132 * S), "POST-QUANTUM AI AGENTS TRACK", font(13, "Semilight"), DIM, 3)

    d.text((x, 186 * S), "SEALED", font=font(128, "Light Display"), fill=WHITE)
    d.text((x, 314 * S), "ORDERS", font=font(128, "Semibold Display"), fill=GOLD)

    body = font(27, "Regular")
    lines = [
        "An AI agent that can read anything,",
        "but only obeys orders sealed to it",
        "and signed by its owner's post-quantum key.",
    ]
    y = 500 * S
    for i, t in enumerate(lines):
        d.text((x, y), t, font=body, fill=(176, 185, 196) if i < 2 else (232, 234, 237))
        y += 44 * S

    cy = 690 * S
    cf = font(17, "Semilight")
    cx = x
    for t in ("ML-KEM-1024 sealing", "ML-DSA-87 signatures", "on-chain spending limits"):
        w = chip(d, cx, cy, t, cf)
        cx += w + 14 * S

    mono = font(16)
    d.text((x, 812 * S), "github.com/kaelah971/sealed-orders", font=mono, fill=(210, 176, 80))
    d.text((x + 470 * S, 812 * S), "live on qorechain-diana testnet", font=mono, fill=DIM)

    # caption under the seal
    cap = font(15)
    label = "ONLY THIS PATH MOVES MONEY"
    tw = d.textlength(label, font=cap)
    tracked(d, ((1215 * S) - tw / 2, 742 * S), label, cap, (198, 170, 90), 2)

    img = img.resize((W, H), Image.LANCZOS)
    os.makedirs("docs", exist_ok=True)
    img.save("docs/cover.png", optimize=True)
    print("docs/cover.png", img.size)


if __name__ == "__main__":
    main()

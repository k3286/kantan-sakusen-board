#!/usr/bin/env python3
"""かんたん作戦ボードのアイコン一式を原画から生成する。

原画: icon-proposals-2026-12-23/icon-A-ball-medium.png（案A。案16の
木目フルコート＋中央再生ボタンに、スコアシートアプリと同じ質感の
ボールを右下へ入れた版。人なし・破線なし。2026-12-23 本人承認）
生成先: 全mipmap（通常/round）・adaptive foreground・store 512・
docs/images/icon.png。adaptive背景色は原画の隅の紺に合わせる。
"""
from pathlib import Path

from PIL import Image, ImageDraw

PROJ = Path(__file__).resolve().parent.parent
SRC = PROJ / "icon-proposals-2026-12-23" / "icon-A-ball-medium.png"
RES = PROJ / "app" / "src" / "main" / "res"
MIPMAPS = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
FOREGROUND_SIZE = 432
FOREGROUND_INNER = 312  # 従来アイコンと同じ余白（安全域内）


def resized(src, size):
    return src.resize((size, size), Image.LANCZOS)


def round_masked(img):
    size = img.width
    mask = Image.new("L", (size * 4, size * 4), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, size * 4, size * 4), fill=255)
    out = img.convert("RGBA")
    out.putalpha(mask.resize((size, size), Image.LANCZOS))
    return out


def main():
    src = Image.open(SRC).convert("RGB")
    assert src.width == src.height, "原画は正方形であること"

    for density, size in MIPMAPS.items():
        folder = RES / f"mipmap-{density}"
        folder.mkdir(parents=True, exist_ok=True)
        resized(src, size).save(folder / "ic_launcher.png")
        round_masked(resized(src, size)).save(folder / "ic_launcher_round.png")

    foreground = Image.new("RGBA", (FOREGROUND_SIZE, FOREGROUND_SIZE), (0, 0, 0, 0))
    offset = (FOREGROUND_SIZE - FOREGROUND_INNER) // 2
    foreground.paste(resized(src, FOREGROUND_INNER), (offset, offset))
    foreground.save(RES / "drawable-nodpi" / "ic_launcher_foreground.png")

    store = resized(src, 512)
    # ストア用512は3か所（プロジェクト直下・store-assets・docs）で同一に保つ
    for rel in ("store-icon-512.png", "store-assets/store-icon-512.png",
                "docs/images/icon.png"):
        out = PROJ / rel
        out.parent.mkdir(parents=True, exist_ok=True)
        store.save(out)

    corner = src.getpixel((2, 2))
    print(f"background #{corner[0]:02X}{corner[1]:02X}{corner[2]:02X}")
    print("generated: mipmaps x5 (normal/round), foreground, store 512, docs icon")


if __name__ == "__main__":
    main()

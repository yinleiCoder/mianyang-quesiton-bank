# -*- coding: utf-8 -*-
"""裁出若干矩形区域并放大拼成一张图，用来核对坐标（抹头像前先看准位置）。

用法：
    python scripts/crop_preview.py 输出.png "图片:cx,cy,r" ...
"""
import os
import sys

from PIL import Image, ImageDraw


def main():
    out = sys.argv[1]
    items = []
    for spec in sys.argv[2:]:
        path, geo = spec.split("|")
        cx, cy, r = [int(v) for v in geo.split(",")]
        im = Image.open(path).convert("RGB")
        box = (max(0, cx - r * 2), max(0, cy - r * 2),
               min(im.width, cx + r * 2), min(im.height, cy + r * 2))
        crop = im.crop(box)
        scale = 3
        crop = crop.resize((crop.width * scale, crop.height * scale), Image.LANCZOS)
        d = ImageDraw.Draw(crop)
        ccx = (cx - box[0]) * scale
        ccy = (cy - box[1]) * scale
        d.ellipse([ccx - r * scale, ccy - r * scale, ccx + r * scale, ccy + r * scale],
                  outline=(255, 0, 0), width=4)
        items.append((os.path.basename(path), crop))
    if not items:
        raise SystemExit("没有区域")
    W = sum(i.width for _n, i in items) + 10 * (len(items) + 1)
    H = max(i.height for _n, i in items) + 30
    canvas = Image.new("RGB", (W, H), (240, 240, 245))
    draw = ImageDraw.Draw(canvas)
    x = 10
    for name, im in items:
        canvas.paste(im, (x, 25))
        draw.text((x + 4, 6), name, fill=(0, 0, 0))
        x += im.width + 10
    canvas.save(out)
    print(f"已保存 {out}（{W}x{H}）")


if __name__ == "__main__":
    main()

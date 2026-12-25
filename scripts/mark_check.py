# -*- coding: utf-8 -*-
"""在图上画一个标红圆圈，用来核对抹除区域是否对准目标（不修改原图）。

用法：
    python scripts/mark_check.py 输出.png "图片|cx,cy,r" ...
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
        d = ImageDraw.Draw(im)
        d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=(255, 0, 0), width=5)
        d.line([cx - 14, cy, cx + 14, cy], fill=(255, 0, 0), width=3)
        d.line([cx, cy - 14, cx, cy + 14], fill=(255, 0, 0), width=3)
        items.append((os.path.basename(path), im))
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

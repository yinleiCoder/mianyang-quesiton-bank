# -*- coding: utf-8 -*-
"""把一批图片的**同一个角落**裁出来拼成联览图，用来批量核对某个区域的残留。

用法：
    python scripts/crop_corner_montage.py 输出.png 左 上 宽 高 图片1 图片2 ...
"""
import os
import sys

from PIL import Image, ImageDraw


def main():
    out = sys.argv[1]
    l, t, w, h = [int(v) for v in sys.argv[2:6]]
    files = sys.argv[6:]
    cols = 5
    cell_w, cell_h = w * 2, h * 2
    items = []
    for f in files:
        im = Image.open(f).convert("RGB").crop((l, t, l + w, t + h)).resize(
            (cell_w, cell_h), Image.LANCZOS
        )
        items.append((os.path.basename(f), im))
    rows = (len(items) + cols - 1) // cols
    W = cols * cell_w + (cols + 1) * 8
    H = rows * cell_h + (rows + 1) * 8
    canvas = Image.new("RGB", (W, H), (245, 245, 250))
    draw = ImageDraw.Draw(canvas)
    for i, (name, im) in enumerate(items):
        r, c = divmod(i, cols)
        x = 8 + c * (cell_w + 8)
        y = 8 + r * (cell_h + 8)
        canvas.paste(im, (x, y))
        draw.text((x + 3, y + 3), name, fill=(200, 0, 0))
    canvas.save(out)
    print(f"已保存 {out}（{W}x{H}）")


if __name__ == "__main__":
    main()

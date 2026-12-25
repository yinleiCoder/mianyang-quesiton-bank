# -*- coding: utf-8 -*-
"""把若干张效果图拼成一张联览图，方便一次性目视复核。

用法：
    python scripts/montage.py 输出.png 图片1 图片2 ...
"""
import os
import sys

from PIL import Image, ImageDraw

COLS = 4
CELL_W = 300
PAD = 8
LABEL_H = 26


def main():
    out = sys.argv[1]
    files = sys.argv[2:]
    imgs = []
    for f in files:
        im = Image.open(f).convert("RGB")
        h = int(im.height * CELL_W / im.width)
        imgs.append((os.path.basename(f), im.resize((CELL_W, h), Image.LANCZOS)))
    if not imgs:
        raise SystemExit("没有图片")
    row_h = max(im.height for _n, im in imgs) + LABEL_H
    rows = (len(imgs) + COLS - 1) // COLS
    W = COLS * CELL_W + (COLS + 1) * PAD
    H = rows * row_h + (rows + 1) * PAD
    canvas = Image.new("RGB", (W, H), (235, 235, 238))
    draw = ImageDraw.Draw(canvas)
    for i, (name, im) in enumerate(imgs):
        r, c = divmod(i, COLS)
        x = PAD + c * (CELL_W + PAD)
        y = PAD + r * (row_h + PAD)
        canvas.paste(im, (x, y + LABEL_H))
        draw.rectangle([x, y, x + CELL_W, y + LABEL_H], fill=(20, 20, 30))
        draw.text((x + 6, y + 7), name, fill=(255, 255, 255))
    canvas.save(out)
    print(f"已保存 {out}（{W}x{H}）")


if __name__ == "__main__":
    main()

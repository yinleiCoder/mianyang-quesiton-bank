# -*- coding: utf-8 -*-
"""按矩形区域做**高斯模糊擦除**（OCR 抓不到、但看得见的东西：车牌、残留单字）。

用法：
    python scripts/erase_region.py 区域文件.json

区域文件格式：
    {
      "docs/产品效果图/windows软件效果图/我的.png": [
        {"rect": [582, 206, 628, 238], "radius": 9}
      ]
    }
"""
import json
import os
import sys
from collections import Counter

from PIL import Image, ImageDraw, ImageFilter


def erase_rect(img, rect, radius):
    W, H = img.size
    x1, y1, x2, y2 = [int(v) for v in rect]
    x1 = max(0, min(x1, W - 1))
    y1 = max(0, min(y1, H - 1))
    x2 = max(x1 + 1, min(x2, W - 1))
    y2 = max(y1 + 1, min(y2, H - 1))
    region = img.crop((x1, y1, x2 + 1, y2 + 1)).filter(
        ImageFilter.GaussianBlur(radius=radius)
    )
    img.paste(region, (x1, y1))


def _ring_color(img, rect, pad=4):
    """取矩形外一圈像素的中位色，当作这块区域的背景色。"""
    x1, y1, x2, y2 = [int(v) for v in rect]
    W, H = img.size
    l = max(0, x1 - pad)
    t = max(0, y1 - pad)
    r = min(W - 1, x2 + pad)
    b = min(H - 1, y2 + pad)
    ring = []
    px = img.load()
    # 取矩形四周各一行/一列
    for x in range(l, r + 1):
        for y in (t, b):
            ring.append(px[x, y])
    for y in range(t, b + 1):
        for x in (l, r):
            ring.append(px[x, y])
    if not ring:
        return (255, 255, 255)
    return tuple(int(Counter(c[ch] for c in ring).most_common(1)[0][0]) for ch in range(3))


def fill_rect(img, rect):
    """把矩形填成它周围的底色（白底卡片上就是抹干净）。"""
    x1, y1, x2, y2 = [int(v) for v in rect]
    W, H = img.size
    x1 = max(0, min(x1, W - 1))
    y1 = max(0, min(y1, H - 1))
    x2 = max(x1 + 1, min(x2, W - 1))
    y2 = max(y1 + 1, min(y2, H - 1))
    color = _ring_color(img, (x1, y1, x2, y2))
    draw = ImageDraw.Draw(img)
    draw.rectangle([x1, y1, x2, y2], fill=color)


def main():
    spec = json.load(open(sys.argv[1], encoding="utf-8"))
    for path, regions in spec.items():
        if not os.path.exists(path):
            print(f"! 找不到 {path}")
            continue
        img = Image.open(path).convert("RGB")
        for reg in regions:
            if reg.get("mode") == "fill":
                fill_rect(img, reg["rect"])
            else:
                erase_rect(img, reg["rect"], reg.get("radius", 10))
        img.save(path)
        print(f"  ✓ {path}（{len(regions)} 个区域已处理）")


if __name__ == "__main__":
    main()

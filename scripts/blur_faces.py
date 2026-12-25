# -*- coding: utf-8 -*-
"""抹掉截图里的**真人头像照片**（OCR 抓不到，但同样是赛队成员的形象标识）。

用法：
    python scripts/blur_faces.py 区域文件.json

区域文件格式：
    {
      "docs/产品效果图/android软件效果图/我的.jpg": [
        {"cx": 173, "cy": 687, "r": 91},
        ...
      ]
    }

处理方式：把圆形区域做**像素化 + 模糊**（比纯模糊更难反推），再与原图的边缘融合。
"""
import json
import os
import sys

from PIL import Image, ImageDraw, ImageFilter


def mask_circle(size, cx, cy, r, feather):
    m = Image.new("L", size, 0)
    d = ImageDraw.Draw(m)
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=255)
    if feather > 0:
        m = m.filter(ImageFilter.GaussianBlur(feather))
    return m


def blur_face(img, cx, cy, r, block=None):
    """像素化（块大小 = block）+ 高斯模糊，再按圆形羽化遮罩贴回。"""
    W, H = img.size
    r = int(r)
    cx, cy = int(cx), int(cy)
    left, top = max(0, cx - r - 2), max(0, cy - r - 2)
    right, bottom = min(W, cx + r + 3), min(H, cy + r + 3)
    if right <= left or bottom <= top:
        return
    patch = img.crop((left, top, right, bottom))
    small = block or max(3, r // 7)
    pw, ph = patch.size
    tiny = patch.resize((max(1, pw // small), max(1, ph // small)), Image.LANCZOS)
    pix = tiny.resize((pw, ph), Image.NEAREST)
    pix = pix.filter(ImageFilter.GaussianBlur(radius=max(1.0, r / 12)))
    m = mask_circle((pw, ph), cx - left, cy - top, r, feather=max(1.0, r / 8))
    img.paste(pix, (left, top), m)


def main():
    spec = json.load(open(sys.argv[1], encoding="utf-8"))
    for path, regions in spec.items():
        if not os.path.exists(path):
            print(f"! 找不到 {path}")
            continue
        img = Image.open(path).convert("RGB")
        for reg in regions:
            blur_face(img, reg["cx"], reg["cy"], reg["r"], reg.get("block"))
        img.save(path)
        print(f"  ✓ {path}（{len(regions)} 处头像已像素化）")


if __name__ == "__main__":
    main()

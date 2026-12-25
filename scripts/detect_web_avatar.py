# -*- coding: utf-8 -*-
"""在网页截图左下角找出「当前登录用户头像」的圆形位置。

网页端的赛队成员头像藏在侧栏最底部，是真人照片，OCR 抓不到，
但位置固定（侧栏底部），可以按像素特征自动定位后做像素化。

用法：
    python scripts/detect_web_avatar.py 图片1 图片2 ...
"""
import json
import sys

from PIL import Image


def detect(path):
    im = Image.open(path).convert("RGB")
    W, H = im.size
    # 侧栏底部、左侧头像大概在这个范围（按宽高等比缩放，适配 1920x1080 与 1280x720）
    k = W / 1920.0
    x0, x1 = int(8 * k), int(80 * k)
    y0, y1 = int(990 * k), min(H - 1, int(1080 * k))
    if x1 <= x0 or y1 <= y0:
        return None
    region = im.crop((x0, y0, x1, y1))
    px = region.load()
    rw, rh = region.size
    # 背景色取右下角（那里一定是侧栏底色）
    bg = px[rw - 3, rh - 3]
    xs, ys = [], []
    for yy in range(rh):
        for xx in range(rw):
            r, g, b = px[xx, yy]
            d = max(abs(r - bg[0]), abs(g - bg[1]), abs(b - bg[2]))
            if d > 60:
                xs.append(xx)
                ys.append(yy)
    if len(xs) < 40:
        return None
    # 只保留头像那一簇：取出现次数最多的行区间（跳过右侧的文字）
    rows = {}
    for yy in ys:
        rows[yy] = rows.get(yy, 0) + 1
    dense = sorted(y for y, c in rows.items() if c >= 4)
    if not dense:
        return None
    y_lo, y_hi = dense[0], dense[-1]
    sel_x = [xx for xx, yy in zip(xs, ys) if y_lo <= yy <= y_hi and xx < 70 * k]
    sel_y = [yy for yy in ys if y_lo <= yy <= y_hi]
    if not sel_x:
        return None
    cx = x0 + (min(sel_x) + max(sel_x)) // 2
    cy = y0 + (min(sel_y) + max(sel_y)) // 2
    r = max(10, (max(sel_y) - min(sel_y)) // 2 + 2)
    return {"cx": int(cx), "cy": int(cy), "r": int(r), "size": [W, H]}


def main():
    out = {}
    for p in sys.argv[1:]:
        d = detect(p)
        if d:
            out[p] = d
            print(f"  {p}  center=({d['cx']},{d['cy']}) r={d['r']} size={d['size']}")
    os.makedirs(".tmp", exist_ok=True)
    with open(".tmp/web_avatars.json", "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=2)
    print(f"共定位 {len(out)} 张")


if __name__ == "__main__":
    main()

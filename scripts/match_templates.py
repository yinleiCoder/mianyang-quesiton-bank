# -*- coding: utf-8 -*-
"""在截图里找出**与某张模板图相同的小头像**的位置（赛队成员的真人/动漫头像）。

做法：归一化互相关（NCC）+ FFT 快速相关，一张 1920×1080 图约 1 秒。
命中位置的圆形区域随后交给 blur_faces.py 像素化。

用法：
    python scripts/match_templates.py 模板.json 输出.json 图片1 图片2 ...

模板.json 格式：
    {
      "sidebar": {"src": "图片路径", "cx": 39, "cy": 1039, "r": 17},
      "author":  {"src": "图片路径", "cx": 646, "cy": 348, "r": 10}
    }
"""
import json
import os
import sys

import numpy as np
from PIL import Image


def to_gray(arr):
    if arr.ndim == 2:
        return arr
    return arr[..., 0] * 0.299 + arr[..., 1] * 0.587 + arr[..., 2] * 0.114


def integral(a):
    return np.pad(a.cumsum(0).cumsum(1), ((1, 0), (1, 0)))


def window_sums(ii, h, w):
    """用积分图求每个 h×w 窗口的和。"""
    H, W = ii.shape[0] - 1, ii.shape[1] - 1
    return ii[h:, w:] - ii[:-h, w:] - ii[h:, :-w] + ii[:-h, :-w]


def ncc_map(img, tpl):
    """返回 img 上每个位置的 NCC（tpl 已是零均值）。"""
    H, W = img.shape
    h, w = tpl.shape
    F = np.fft.rfft2(img)
    T = np.fft.rfft2(tpl[::-1, ::-1], s=img.shape)
    corr = np.fft.irfft2(F * T, s=img.shape)
    corr = corr[h - 1:H, w - 1:W]
    n = h * w
    s1 = window_sums(integral(img.astype(np.float64)), h, w)
    s2 = window_sums(integral((img.astype(np.float64)) ** 2), h, w)
    var = s2 - (s1 * s1) / n
    var[var < 1e-6] = 1e-6
    denom = np.sqrt(var) * (np.linalg.norm(tpl) + 1e-9)
    return corr / denom


def find_matches(path, tpl, thr=0.85):
    im = Image.open(path).convert("L")
    a = to_gray(np.asarray(im, dtype=np.float32))
    h, w = tpl.shape
    if a.shape[0] < h or a.shape[1] < w:
        return []
    t = tpl - tpl.mean()
    m = ncc_map(a, t)
    hits = []
    used = np.zeros_like(m, dtype=bool)
    ys, xs = np.where(m >= thr)
    order = np.argsort(-m[ys, xs])
    for k in order:
        y, x = int(ys[k]), int(xs[k])
        if used[y:y + h, x:x + w].any():
            continue
        used[y:y + h, x:x + w] = True
        hits.append((x + w // 2, y + h // 2, float(m[y, x])))
    return hits


def load_template(spec):
    im = Image.open(spec["src"]).convert("L")
    cx, cy, r = spec["cx"], spec["cy"], spec["r"]
    crop = im.crop((cx - r, cy - r, cx + r + 1, cy + r + 1))
    return np.asarray(crop, dtype=np.float32)


def main():
    tmpl_specs = json.load(open(sys.argv[1], encoding="utf-8"))
    out_path = sys.argv[2]
    files = sys.argv[3:]
    templates = {k: load_template(v) for k, v in tmpl_specs.items()}
    result = {}
    for p in files:
        hits = []
        for name, tpl in templates.items():
            for (x, y, score) in find_matches(p, tpl):
                r = tmpl_specs[name]["r"]
                hits.append({"cx": x, "cy": y, "r": r + 1, "score": round(score, 3),
                             "tpl": name})
        if hits:
            result[p.replace("\\", "/")] = hits
            print(f"  {os.path.basename(p)}: {len(hits)} 处")
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=2)
    print(f"共命中 {sum(len(v) for v in result.values())} 处 → {out_path}")


if __name__ == "__main__":
    main()

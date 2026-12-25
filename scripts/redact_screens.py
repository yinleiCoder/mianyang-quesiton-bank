# -*- coding: utf-8 -*-
"""
效果图脱敏：把截图里出现的「赛队相关信息」抹掉。

要抹掉的东西（省赛要求：截图里不能暴露市州 / 学校 / 校徽 / 有标识的字母数字）：
  * 市州与区县：绵阳、盐亭、三台、北川、安州、平武、梓潼、江油、游仙、成都
  * 市/校的英文标识码：MIANYANG、CHENGDU
  * 学校名：以「职中」结尾的全部学校（含盐亭职中等）
  * 赛队成员姓名：尹磊 / 尹知夏 / 尹唐涛 / 尹小磊（含所有「尹X」两字名）
  * 赛队账号标识：1099129793、yl1099129793、yinlei19980505、13795950539、18282554435

做法：
  1. OCR 出每个文本块的四边形；
  2. 命中敏感词（子串命中即算）就把整块当成待抹区域；
  3. 在文字框外围采样一圈像素取中位数当作「背景色」，用背景色把框填掉 —— 于是文字彻底消失，
     看上去像本来就没写过，而不是打了马赛克。

用法：
    python scripts/redact_screens.py <图片目录> [...]        # 处理目录下的全部图片
    python scripts/redact_screens.py --report <图片目录>     # 只报告命中，不改图
"""
import argparse
import json
import os
import re
import sys
from collections import Counter

from PIL import Image, ImageFilter

# ---------------------------------------------------------------- 敏感词表

CITY_TOKENS = [
    "绵阳", "盐亭", "三台", "北川", "安州", "平武", "梓潼", "江油", "游仙", "成都",
]
CODE_TOKENS = ["MIANYANG", "CHENGDU"]
# 注意：品牌名「职教高考联盟」不能算学校名，别把「职教」放进这张表
SCHOOL_TOKENS = ["职中", "中等职业", "职业技术学校"]
TEAM_NAMES = ["尹磊", "尹知夏", "尹唐涛", "尹小磊", "唐涛"]
ACCOUNT_TOKENS = [
    "1099129793", "yl1099129793", "yinlei19980505",
    "13795950539", "18282554435", "Yl13795950539",
]
# 赛队作者的个人域名（"联系作者 · 作者主页：yinleilei.cn"）
DOMAIN_TOKENS = ["yinleilei"]
# 任何「尹 + 一到两个汉字」都按赛队成员处理
TEAM_NAME_RE = re.compile(r"尹[\u4e00-\u9fa5]{1,2}")

IMG_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}


def _normalize_with_map(text):
    """去掉空白，并保留「归一化字符位置 → 原文字符位置」的映射。

    界面上的手机号是分组的（"137 9595 0539"），比对前得把空白去掉，
    但抹的时候又得按原图上的位置来，所以这里留一张映射表。
    """
    norm_chars = []
    pos_map = []
    for i, ch in enumerate(text):
        if ch.isspace():
            continue
        norm_chars.append(ch)
        pos_map.append(i)
    return "".join(norm_chars), pos_map


def find_spans(text: str):
    """返回 (命中的词列表, [(start, length), ...])，start/length 是原文字符下标。"""
    t = (text or "").strip()
    if not t:
        return [], []
    hits = []
    spans = []
    norm, pos_map = _normalize_with_map(t)
    norm_low = norm.lower()

    def add(tok, needle=None):
        """在原文字符坐标里找 needle（默认 tok），记成一段。"""
        hits.append(tok)
        hay = norm if needle is None else needle
        if needle is None:
            idx = norm.find(tok)
        else:
            idx = hay.find(needle)
        if idx < 0:
            return
        if idx >= len(pos_map):
            return
        s = pos_map[idx]
        e = pos_map[min(idx + len(tok) - 1, len(pos_map) - 1)] + 1
        spans.append((s, e - s))

    for tok in CITY_TOKENS:
        # OSS 的「（成都）」是对象存储地域，不是队伍所在市，别当成市州抹掉
        if "OSS" in t.upper() and tok in ("成都",):
            continue
        if tok in norm:
            add(tok)
    for tok in CODE_TOKENS:
        if tok.lower() in norm_low:
            add(tok, tok.lower())
    for tok in SCHOOL_TOKENS:
        if tok in norm:
            add(tok)
    for tok in TEAM_NAMES:
        if tok in norm:
            add(tok)
    # 头像位上的单字姓氏（"尹"）也算队伍标识：名字被抹了，头像上的姓还在
    if norm.strip() == "尹":
        add("尹")
    # 校名被抹掉一半后会只剩一个字（"盐"），那一个字照样指向盐亭，不能留
    if norm.strip() in ("盐", "亭"):
        add(norm.strip())
    for m in TEAM_NAME_RE.finditer(norm):
        if m.group(0) not in hits:
            add(m.group(0))
    for tok in ACCOUNT_TOKENS:
        if tok.lower() in norm_low:
            add(tok, tok.lower())
    for tok in DOMAIN_TOKENS:
        if tok.lower() in norm_low:
            add(tok, tok.lower())
    return hits, spans


def is_sensitive(text: str):
    """只要判断是否敏感时用它。"""
    hits, _spans = find_spans(text)
    return hits


# ---------------------------------------------------------------- OCR

_ocr = None


def get_ocr():
    global _ocr
    if _ocr is None:
        from rapidocr_onnxruntime import RapidOCR

        _ocr = RapidOCR()
    return _ocr


def ocr_boxes(path):
    """返回 [(text, (x1,y1,x2,y2)), ...]，坐标为原图像素。"""
    engine = get_ocr()
    result, _ = engine(path)
    out = []
    if not result:
        return out
    for item in result:
        # rapidocr: [quad, text, score]
        quad, text = item[0], item[1]
        xs = [p[0] for p in quad]
        ys = [p[1] for p in quad]
        out.append((text, (min(xs), min(ys), max(xs), max(ys))))
    return out


# ---------------------------------------------------------------- 抹除

def sample_background(img, box, pad=6, ring=14):
    """判断这块底是「纯色卡片」还是「照片/渐变」，并给出代表色。

    做法：把文字框往外扩一圈取样，算一个颜色离代表色很近的像素占比。
    纯色卡片上这个占比很高（>0.8），照片/渐变上很低。
    返回 (代表色, 集中度)。
    """
    x1, y1, x2, y2 = box
    W, H = img.size
    left = max(0, int(x1) - pad - ring)
    top = max(0, int(y1) - pad - ring)
    right = min(W, int(x2) + pad + ring)
    bottom = min(H, int(y2) + pad + ring)
    region = img.crop((left, top, right, bottom)).convert("RGB")
    px = region.load()
    rw, rh = region.size
    samples = []
    for yy in range(rh):
        for xx in range(rw):
            samples.append(px[xx, yy])
    if not samples:
        return (255, 255, 255), 1.0
    med = []
    for ch in range(3):
        med.append(int(Counter(s[ch] for s in samples).most_common(1)[0][0]))
    near = sum(
        1
        for s in samples
        if max(abs(s[0] - med[0]), abs(s[1] - med[1]), abs(s[2] - med[2])) <= 28
    ) / len(samples)
    return tuple(med), near


def redact_image(path, dry=False, pad=2):
    boxes = ocr_boxes(path)
    hits = []
    for text, box in boxes:
        matched, spans = find_spans(text)
        if not matched or not spans:
            continue
        total = max(1, len(text.strip()))
        # 合并重叠的敏感段
        spans = sorted(spans)
        merged = []
        for s, l in spans:
            if merged and s <= merged[-1][0] + merged[-1][1]:
                e = max(merged[-1][0] + merged[-1][1], s + l)
                merged[-1] = (merged[-1][0], e - merged[-1][0])
            else:
                merged.append((s, l))
        # 敏感部分占了大半 → 整块抹掉；否则只抹敏感段（保住「题源：」「市区：」这些前缀）
        # 阈值取 0.6：OCR 常把「盐亭职中」读成「盐职中」，命中「职中」占 2/3，
        # 用 0.7 就会只抹掉「职中」而把「盐」留在屏幕上。
        covered = sum(l for _s, l in merged)
        x1, y1, x2, y2 = box
        w = x2 - x1
        targets = []
        if covered >= total * 0.6:
            targets = [(x1, y1, x2, y2)]
        else:
            for s, l in merged:
                sx1 = x1 + w * (s / total)
                sx2 = x1 + w * ((s + l) / total)
                targets.append((sx1, y1, sx2, y2))
        hits.append({"text": text, "box": box, "targets": targets, "matched": matched})
    if not hits:
        return hits
    if dry:
        return hits
    img = Image.open(path).convert("RGB")
    W, H = img.size
    for h in hits:
        for (x1, y1, x2, y2) in h["targets"]:
            bx1 = max(0, int(x1) - pad)
            by1 = max(0, int(y1) - pad)
            bx2 = min(W - 1, int(x2) + pad)
            by2 = min(H - 1, int(y2) + pad)
            if bx2 <= bx1 or by2 <= by1:
                continue
            color, concentration = sample_background(img, (x1, y1, x2, y2))
            if concentration < 0.8:
                # 照片/渐变底：填纯色会很突兀，改用模糊糊掉字形，保留照片本身的纹理
                radius = max(3.0, (by2 - by1) / 4.5)
                region = img.crop((bx1, by1, bx2 + 1, by2 + 1)).filter(
                    ImageFilter.GaussianBlur(radius=radius)
                )
                img.paste(region, (bx1, by1))
            else:
                draw = img.load()
                for yy in range(by1, by2 + 1):
                    for xx in range(bx1, bx2 + 1):
                        draw[xx, yy] = color
    # 保存时保持原格式：.jpg 存 JPEG、.png 存 PNG（别让 .jpg 里塞 PNG 数据）
    ext = os.path.splitext(path)[1].lower()
    if ext in (".jpg", ".jpeg"):
        out = path + ".tmp.jpg"
        img.save(out, "JPEG", quality=92, subsampling=0)
    else:
        out = path + ".tmp.png"
        img.save(out)
    os.replace(out, path)
    return hits


def iter_images(paths):
    for p in paths:
        if os.path.isdir(p):
            for root, _dirs, files in os.walk(p):
                for f in sorted(files):
                    fp = os.path.join(root, f)
                    if os.path.splitext(f)[1].lower() in IMG_EXTS and not f.endswith(".tmp.png"):
                        yield fp
        elif os.path.splitext(p)[1].lower() in IMG_EXTS:
            yield p


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("paths", nargs="+")
    ap.add_argument("--report", action="store_true", help="只报告命中，不改图")
    ap.add_argument("--json", action="store_true", help="以 JSON 输出")
    args = ap.parse_args()

    report = {}
    total = 0
    for fp in iter_images(args.paths):
        try:
            hits = redact_image(fp, dry=args.report)
        except Exception as exc:  # 单张失败不影响整体
            print(f"! {fp}: {exc}", file=sys.stderr)
            continue
        if hits:
            total += 1
            report[os.path.basename(fp)] = hits
            for h in hits:
                print(f"  {os.path.basename(fp)}  {h['matched']}  «{h['text']}»  {tuple(int(v) for v in h['box'])}")
    print(f"\n共 {total} 张命中。")
    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()

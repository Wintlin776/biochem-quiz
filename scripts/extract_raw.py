#!/usr/bin/env python3
import os
import re
import json
import subprocess

PDF_PATH = "/Users/wintlin/.gemini/antigravity/brain/ab5f555d-0335-4847-bb0f-68a1c4e55193/.user_uploaded/media_1797674082121_23be2a67.pdf"
BASE_DIR = "/Users/wintlin/.gemini/antigravity/scratch/biochem-quiz"
RAW_DIR = os.path.join(BASE_DIR, "data", "raw")
os.makedirs(RAW_DIR, exist_ok=True)

# (chapter_num, start_page, end_page, title_fallback)
CHAPTERS = [
    (1, 13, 31, "第一章 蛋白质的结构与功能"),
    (2, 32, 48, "第二章 酶与酶促反应"),
    (3, 49, 60, "第三章 核酸的结构与功能"),
    (4, 61, 70, "第四章 糖蛋白和蛋白聚糖的结构与功能"),
    (5, 71, 79, "第五章 水和无机元素"),
    (6, 80, 86, "第六章 维生素"),
    (7, 87, 110, "第七章 糖代谢"),
    (8, 111, 133, "第八章 脂质代谢"),
    (9, 134, 162, "第九章 氨基酸代谢"),
    (10, 163, 180, "第十章 生物氧化"),
    (11, 181, 188, "第十一章 核苷酸代谢"),
    (12, 189, 202, "第十二章 代谢的整合与调节"),
    (13, 203, 209, "第十三章 真核基因与基因组"),
    (14, 210, 222, "第十四章 DNA的合成"),
    (15, 223, 236, "第十五章 RNA的生物合成"),
    (16, 237, 252, "第十六章 蛋白质的合成"),
    (17, 253, 281, "第十七章 基因表达调控"),
    (18, 282, 296, "第十八章 常用的分子生物学技术"),
    (19, 297, 308, "第十九章 DNA重组和重组DNA技术"),
    (20, 309, 322, "第二十章 细胞信号转导与疾病"),
    (21, 323, 329, "第二十一章 DNA损伤和损伤修复"),
    (22, 330, 346, "第二十二章 疾病相关基因"),
    (23, 347, 355, "第二十三章 癌症的分子基础"),
    (24, 356, 368, "第二十四章 基因诊断和基因治疗"),
    (25, 369, 379, "第二十五章 肝的生物化学"),
    (26, 380, 386, "第二十六章 血液的生物化学"),
    (27, 387, 401, "第二十七章 其他重要器官和组织的生物化学"),
]

def main():
    print("Running pdftotext -layout...")
    raw_bytes = subprocess.check_output(["pdftotext", "-layout", PDF_PATH, "-"])
    full_text = raw_bytes.decode("utf-8", errors="replace")
    pages = full_text.split("\x0c")
    if pages and not pages[-1].strip():
        pages = pages[:-1]
    print(f"Extracted {len(pages)} pages.")

    # Save TOC
    toc_text = "\n".join(f"--- PAGE {p} ---\n{pages[p-1]}" for p in range(7, 12))
    with open(os.path.join(RAW_DIR, "toc.txt"), "w", encoding="utf-8") as f:
        f.write(toc_text)

    # Also detect part headers directly from TOC to determine part mapping
    part_map = {}
    current_part = (1, "第一篇 生物分子结构与功能")
    for line in toc_text.splitlines():
        ls = re.sub(r"\s+", " ", line).strip()
        m_part = re.match(r"^(第\s*[一二三四]\s*篇)\s*(.+?)\s*\.{2,}", ls)
        if m_part:
            p_label = re.sub(r"\s+", "", m_part.group(1))
            p_name = re.sub(r"\s+", "", m_part.group(2))
            p_num = {"第一篇": 1, "第二篇": 2, "第三篇": 3, "第四篇": 4}.get(p_label, 1)
            current_part = (p_num, f"{p_label} {p_name}")
        m_ch = re.match(r"^第([一二三四五六七八九十百]+)章\s", ls)
        if m_ch:
            cn = m_ch.group(1)
            part_map[cn] = current_part

    def cn_to_int(s):
        vals = {"一":1,"二":2,"三":3,"四":4,"五":5,"六":6,"七":7,"八":8,"九":9}
        if s == "十": return 10
        if "十" in s:
            parts = s.split("十")
            tens = vals.get(parts[0], 1) if parts[0] else 1
            ones = vals.get(parts[1], 0) if parts[1] else 0
            return tens * 10 + ones
        return vals.get(s, 0)

    ch_part_info = {}
    for cn, pinfo in part_map.items():
        ch_part_info[cn_to_int(cn)] = pinfo

    print("Part mapping from TOC:")
    for ch_num in sorted(ch_part_info):
        print(f"  Ch{ch_num:02d} -> {ch_part_info[ch_num]}")

    # Check page headers for each chapter as well
    meta = []
    exercise_page_ranges = []

    for ch_num, start_p, end_p, title in CHAPTERS:
        # Collect lines with page markers
        combined_lines = []
        for p in range(start_p, end_p + 1):
            combined_lines.append((p, f"--- PAGE {p} ---"))
            for line in pages[p - 1].splitlines():
                combined_lines.append((p, line))

        # Find exact line index for standalone "习题" and "参考答案"
        ex_idx = None
        ans_idx = None
        for idx, (p, line) in enumerate(combined_lines):
            stripped = re.sub(r"\s+", "", line)
            if ex_idx is None and stripped in ("习题", "二、习题", "三、习题"):
                ex_idx = idx
            elif ex_idx is not None and ans_idx is None and stripped in ("参考答案", "三、参考答案", "四、参考答案"):
                ans_idx = idx

        if ex_idx is None or ans_idx is None:
            print(f"WARNING Ch{ch_num:02d}: ex_idx={ex_idx}, ans_idx={ans_idx}")

        notes_lines = combined_lines[:ex_idx] if ex_idx is not None else combined_lines
        ex_lines = combined_lines[ex_idx:ans_idx] if (ex_idx is not None and ans_idx is not None) else []
        ans_lines = combined_lines[ans_idx:] if ans_idx is not None else []

        ex_start_p = combined_lines[ex_idx][0] if ex_idx is not None else start_p
        ans_start_p = combined_lines[ans_idx][0] if ans_idx is not None else end_p
        exercise_page_ranges.append((ch_num, ex_start_p, end_p))

        # Detect part from page header inside chapter (fallback to TOC)
        part_num, part_title = ch_part_info.get(ch_num, (1, "第一篇 生物分子结构与功能"))
        header_part = None
        for p in range(start_p, min(start_p + 3, end_p + 1)):
            for line in pages[p - 1].splitlines()[:5]:
                ls = re.sub(r"\s+", " ", line).strip()
                mp = re.match(r"^(第[一二三四]篇\s+\S+)", ls)
                if mp:
                    header_part = mp.group(1)
                    break
            if header_part:
                break

        with open(os.path.join(RAW_DIR, f"ch{ch_num:02d}_notes.txt"), "w", encoding="utf-8") as f:
            f.write("\n".join(line for _, line in notes_lines) + "\n")

        with open(os.path.join(RAW_DIR, f"ch{ch_num:02d}_exercises.txt"), "w", encoding="utf-8") as f:
            f.write(f"=== CHAPTER {ch_num}: {title} ===\n")
            f.write("=== SECTION: EXERCISES ===\n")
            if ex_lines:
                f.write(f"--- PAGE {ex_start_p} ---\n")
                f.write("\n".join(line for _, line in ex_lines) + "\n")
            f.write("=== SECTION: ANSWERS ===\n")
            if ans_lines:
                f.write(f"--- PAGE {ans_start_p} ---\n")
                f.write("\n".join(line for _, line in ans_lines) + "\n")

        # Also save split ex / ans separately for easier parsing
        with open(os.path.join(RAW_DIR, f"ch{ch_num:02d}_q.txt"), "w", encoding="utf-8") as f:
            f.write(f"--- PAGE {ex_start_p} ---\n")
            f.write("\n".join(line for _, line in ex_lines) + "\n")
        with open(os.path.join(RAW_DIR, f"ch{ch_num:02d}_a.txt"), "w", encoding="utf-8") as f:
            f.write(f"--- PAGE {ans_start_p} ---\n")
            f.write("\n".join(line for _, line in ans_lines) + "\n")

        meta.append({
            "chapter": ch_num,
            "part": part_num,
            "partTitle": part_title,
            "headerPart": header_part,
            "title": title,
            "startPage": start_p,
            "exStartPage": ex_start_p,
            "ansStartPage": ans_start_p,
            "endPage": end_p,
            "exChars": sum(len(l) for _, l in ex_lines),
            "ansChars": sum(len(l) for _, l in ans_lines),
        })
        print(f"Ch{ch_num:02d} (P{start_p}-{end_p}, ex P{ex_start_p}, ans P{ans_start_p}) | part={part_title} | header={header_part} | q_chars={meta[-1]['exChars']} a_chars={meta[-1]['ansChars']}")

    with open(os.path.join(RAW_DIR, "chapters_meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)

    # Check images on exercise/answer pages
    print("\n=== IMAGES ON EXERCISE/ANSWER PAGES ===")
    img_out = subprocess.check_output(["pdfimages", "-list", PDF_PATH]).decode("utf-8", errors="replace")
    img_hits = []
    for line in img_out.splitlines()[2:]:
        parts = line.split()
        if len(parts) < 6 or parts[2] != "image":
            continue
        p = int(parts[0])
        num = int(parts[1])
        w = int(parts[3])
        h = int(parts[4])
        # filter out 2px divider lines
        if w <= 5 or h <= 5:
            continue
        for ch_num, ex_s, end_p in exercise_page_ranges:
            if ex_s <= p <= end_p:
                img_hits.append((ch_num, p, num, w, h))
                print(f"  Ch{ch_num:02d} P{p} img#{num}: {w}x{h}")
                break
    with open(os.path.join(RAW_DIR, "exercise_images.json"), "w", encoding="utf-8") as f:
        json.dump(img_hits, f, indent=2)

if __name__ == "__main__":
    main()

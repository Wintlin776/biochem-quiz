#!/usr/bin/env python3
"""Parse 马原选择题库（题目+答案）.txt into mayuan/data/questions.js.

Usage:
  python3 scripts/parse_mayuan.py <path-to-txt> [output-js-path]
"""

import json
import re
import sys
from collections import Counter
from pathlib import Path

SECTION_RE = re.compile(r"^(导论|第[一二三四五六七八九十]+章\s+.+|附录\s+.+)$")
SUBHEAD_RE = re.compile(r"^[一二三四五六七八九十]+、\s*(单项选择题|多项选择题)$")
Q_START_RE = re.compile(r"^(\d+)[．\.、]\s*(.*)$")
OPT_START_RE = re.compile(r"^([A-H])[．\.、]\s*(.*)$")
ANS_RE = re.compile(r"^【答案】\s*(.+)$")


def parse_file(src_path: Path):
    lines = src_path.read_text(encoding="utf-8").splitlines()
    raw_sections = []
    cur_sec = None
    cur_sub = None
    cur_lines = []

    def flush_sub():
        nonlocal cur_sub, cur_lines
        if cur_sec is not None and cur_sub is not None and cur_lines:
            cur_sec["subs"].append((cur_sub, cur_lines))
        cur_sub = None
        cur_lines = []

    for raw in lines:
        s = raw.strip()
        if not s or set(s) <= {"=", "-"}:
            continue
        if s.startswith(("马克思主义基本原理 · 选择题库", "来源：", "共 ")):
            continue
        if SECTION_RE.match(s):
            flush_sub()
            cur_sec = {"title": re.sub(r"\s+", " ", s), "subs": []}
            raw_sections.append(cur_sec)
            continue
        sm = SUBHEAD_RE.match(s)
        if sm and cur_sec is not None:
            flush_sub()
            cur_sub = "A1" if "单项" in sm.group(1) else "X"
            continue
        if cur_sub is not None:
            cur_lines.append(raw)
    flush_sub()

    chapters = []
    all_questions = []
    for idx, sec in enumerate(raw_sections, 1):
        title = sec["title"]
        is_appendix = title.startswith("附录")
        part = 2 if is_appendix else 1
        part_title = "附录 · 2025 考研真题" if is_appendix else "教材章节 · 导论–第 7 章"
        id_prefix = "app2025" if is_appendix else ("intro" if idx == 1 else f"ch{idx - 1:02d}")
        qs = []
        for sub_type, sub_lines in sec["subs"]:
            qs.extend(parse_questions(sub_lines, idx, sub_type, id_prefix))

        sc = Counter(q["subType"] for q in qs)
        chapters.append({
            "chapter": idx,
            "title": title,
            "part": part,
            "partTitle": part_title,
            "counts": {
                "mcq": len(qs),
                "a1": sc["A1"],
                "x": sc["X"],
                "total": len(qs),
            },
        })
        all_questions.extend(qs)

    return chapters, all_questions


def parse_questions(lines, ch_num: int, sub_type: str, id_prefix: str):
    items = []
    chunks = []
    cur = None
    for raw in lines:
        s = raw.strip()
        if not s:
            continue
        qm = Q_START_RE.match(s)
        if qm:
            num = int(qm.group(1))
            if cur is None or any(ANS_RE.match(x.strip()) for x in cur):
                cur = [raw]
                chunks.append((num, cur))
                continue
        if cur is not None:
            cur.append(raw)

    type_code = "mcq" if sub_type == "A1" else "x"
    for num, chunk in chunks:
        ans_idx = next((i for i, l in enumerate(chunk) if ANS_RE.match(l.strip())), None)
        assert ans_idx is not None, f"Missing 【答案】 in ch{ch_num} {sub_type} #{num}: {chunk[0]}"
        ans_raw = ANS_RE.match(chunk[ans_idx].strip()).group(1)
        ans_clean = re.sub(r"[^A-Ha-h]", "", ans_raw).upper()
        if sub_type == "X":
            ans_clean = "".join(sorted(set(ans_clean)))

        body = chunk[:ans_idx]
        first = Q_START_RE.match(body[0].strip())
        stem_lines = [first.group(2).strip()]
        options = {}
        cur_opt = None
        for line in body[1:]:
            st = line.strip()
            om = OPT_START_RE.match(st)
            if om and (cur_opt is not None or om.group(1) == "A"):
                cur_opt = om.group(1)
                options[cur_opt] = om.group(2).strip()
            elif cur_opt is not None:
                options[cur_opt] = (options[cur_opt] + " " + st).strip()
            else:
                stem_lines.append(st)

        stem = " ".join(x for x in stem_lines if x).replace("\u3000", " ")
        stem = re.sub(r"[ \t]+", " ", stem).strip()

        # Validate
        assert stem, f"Empty stem in {id_prefix}-{type_code}-{num:03d}"
        assert len(options) >= 2, f"Too few options in {id_prefix}-{type_code}-{num:03d}: {options}"
        assert all(c in options for c in ans_clean), f"Answer {ans_clean} not in {list(options)} for {id_prefix}-{type_code}-{num:03d}"
        if sub_type == "A1":
            assert len(ans_clean) == 1, f"A1 answer len != 1: {ans_clean} in {id_prefix}-{type_code}-{num:03d}"
        else:
            assert len(ans_clean) >= 2, f"X answer len < 2: {ans_clean} in {id_prefix}-{type_code}-{num:03d}"

        items.append({
            "id": f"{id_prefix}-{type_code}-{num:03d}",
            "chapter": ch_num,
            "type": "mcq",
            "subType": sub_type,
            "num": num,
            "stem": stem,
            "options": options,
            "answer": ans_clean,
            "groupPrompt": "",
        })
    return items


def main():
    if len(sys.argv) < 2:
        print("Usage: parse_mayuan.py <txt-path> [output-js]", file=sys.stderr)
        sys.exit(1)
    src = Path(sys.argv[1])
    out = Path(sys.argv[2]) if len(sys.argv) >= 3 else Path("mayuan/data/questions.js")

    chapters, questions = parse_file(src)
    # Cross-check against raw 【答案】 markers
    raw_markers = len(re.findall(r"【答案】", src.read_text(encoding="utf-8")))
    assert len(questions) == raw_markers, f"Mismatch: parsed={len(questions)}, raw={raw_markers}"

    # Ensure unique IDs
    ids = [q["id"] for q in questions]
    dupes = [k for k, v in Counter(ids).items() if v > 1]
    assert not dupes, f"Duplicate IDs: {dupes[:10]}"

    sc = Counter(q["subType"] for q in questions)
    meta = {
        "title": "马克思主义基本原理选择题库",
        "totalChapters": len(chapters),
        "totalQuestions": len(questions),
        "counts": {
            "mcq": len(questions),
            "a1": sc["A1"],
            "x": sc["X"],
            "total": len(questions),
        },
    }
    data = {"meta": meta, "chapters": chapters, "questions": questions}
    out.parent.mkdir(parents=True, exist_ok=True)
    payload = "window.MAYUAN_DATA = " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n"
    out.write_text(payload, encoding="utf-8")

    print(f"Wrote {out} ({len(payload.encode('utf-8')):,} bytes)")
    print("META:", json.dumps(meta, ensure_ascii=False, indent=2))
    print("\nCHAPTERS:")
    for c in chapters:
        ct = c["counts"]
        print(f"  ch{c['chapter']:02d} [{c['partTitle']}] {c['title']}: total={ct['total']} (A1={ct['a1']} X={ct['x']})")


if __name__ == "__main__":
    main()

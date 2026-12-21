#!/usr/bin/env python3
"""Parse the proofread Medical Immunology TXT archive into immunology/data/questions.js.

Usage:
  python3 scripts/parse_immunology.py <path-to-分章TXT-dir> [output-js-path]
"""

import json
import os
import re
import sys
from collections import Counter
from pathlib import Path

SECTION_MAP = [
    ("名词解释", ("term", "名词解释")),
    ("填空题", ("blank", "填空题")),
    ("判断并改错", ("judge", "判断改错")),
    ("单项选择题", ("mcq", "A1")),
    ("多项选择题", ("mcq", "X")),
    ("简答题", ("short", "简答题")),
    ("论述题", ("essay", "论述题")),
]

CHAPTER_FILE_RE = re.compile(r"^第(\d{2})章_(.+)\.txt$")
SECTION_HEAD_RE = re.compile(r"^[一二三四五六七八九十]+、\s*(.+)$")
MOCK_HEAD_RE = re.compile(r"^(模拟试题[ⅠⅡⅢ]+)(?:（([^）]+)）)?$")
Q_START_RE = re.compile(r"^(\d+)[．\.、]\s*(.*)$")
OPT_LINE_RE = re.compile(r"([A-H])[．\.、]\s*")
ANS_MARKER_RE = re.compile(r"【(?:参考答案|答案)】\s*(.*)$")

# Convert safe scientific subscript notation like V_H, C_H1, C_L, etc. to HTML <sub>
SUBSCRIPT_TOKENS = [
    (r"(?<![A-Za-z0-9_])V_H(?![A-Za-z0-9_])", "V<sub>H</sub>"),
    (r"(?<![A-Za-z0-9_])V_L(?![A-Za-z0-9_])", "V<sub>L</sub>"),
    (r"(?<![A-Za-z0-9_])C_H(\d*)(?![A-Za-z0-9_])", r"C<sub>H\1</sub>"),
    (r"(?<![A-Za-z0-9_])C_L(\d*)(?![A-Za-z0-9_])", r"C<sub>L\1</sub>"),
    (r"(?<![A-Za-z0-9_])β_2m(?![A-Za-z0-9_])", "β<sub>2</sub>m"),
]

# Standard textbook English equivalents for the 13 term items without parenthesized English
TERM_ENGLISH_FALLBACK = {
    "ch08-term-005": ("CD4+CD25+ regulatory T cell (CD4+CD25+ Tr cell)", "CD4+CD25+Tr细胞"),
    "ch09-term-010": ("exogenous antigen presentation pathway", "外源性抗原提呈途径"),
    "ch09-term-011": ("endogenous antigen presentation pathway", "内源性抗原提呈途径"),
    "mock2-term-001": ("epitope", "表位"),
    "mock2-term-002": ("cytokine", "细胞因子"),
    "mock2-term-003": ("pathogen-associated molecular pattern (PAMP)", "病原相关分子模式"),
    "mock2-term-004": ("internal image of antigen", "抗原内影像"),
    "mock2-term-005": ("hypersensitivity", "超敏反应"),
    "mock3-term-001": ("antigen", "抗原"),
    "mock3-term-002": ("complement", "补体"),
    "mock3-term-003": ("cytokine", "细胞因子"),
    "mock3-term-005": ("TCR-CD3 complex", "TCR-CD3复合物"),
    "mock3-term-006": ("hypersensitivity", "超敏反应"),
}

TERM_PAREN_EN_RE = re.compile(r"^(.*?)\s*[（(]([A-Za-z][^）)]*)[）)]\s*$")


def convert_term_to_english(rec_id: str, stem: str, answer: str, missing_answer: bool):
    """Use the English term as the stem, and preserve the Chinese term name in the answer."""
    s = stem.strip()
    en_term = ""
    zh_term = ""
    m = TERM_PAREN_EN_RE.match(s)
    if m:
        zh_term = m.group(1).strip()
        en_term = m.group(2).strip()
    elif rec_id in TERM_ENGLISH_FALLBACK:
        en_term, zh_term = TERM_ENGLISH_FALLBACK[rec_id]
    elif not re.search(r"[\u4e00-\u9fff]", s):
        en_term = s
    else:
        return stem, answer

    new_answer = answer
    if zh_term:
        if missing_answer:
            new_answer = f"{zh_term}（原书未提供参考答案）"
        elif not answer.startswith(zh_term):
            new_answer = f"{zh_term}：{answer}"
    return en_term, new_answer


def normalize_text(text: str) -> str:
    s = text.replace("\u3000", " ").strip()
    s = re.sub(r"[ \t]+", " ", s)
    return s


def format_rich_text(text: str) -> str:
    s = text.strip()
    s = re.sub(r"\n{3,}", "\n\n", s)
    # Apply safe subscripts only outside blank underscores (____)
    for pat, rep in SUBSCRIPT_TOKENS:
        s = re.sub(pat, rep, s)
    return s


def parse_section_kind(heading: str):
    for key, val in SECTION_MAP:
        if key in heading:
            return val
    return None


def parse_options(lines):
    """Parse MCQ option lines supporting multiple options per line (separated by spaces/fullwidth spaces)."""
    options = {}
    current_key = None
    for raw_line in lines:
        line = raw_line.strip()
        if not line:
            continue
        # Match option markers like "A．..." "B．..." on a single line.
        # Require start-of-line or >=2 spaces (or fullwidth space) before a marker so e.g. "C. elegans" isn't split falsely.
        matches = list(re.finditer(r"(?:^|\u3000{1,}|[ \t]{2,})([A-H])[．\.、]\s*", line))
        # Validate that matched keys are strictly advancing (A->B->C...) or start at A
        valid_matches = []
        for m in matches:
            k = m.group(1)
            if not valid_matches and not options and k == "A":
                valid_matches.append(m)
            elif valid_matches:
                if ord(k) == ord(valid_matches[-1].group(1)) + 1:
                    valid_matches.append(m)
            elif options:
                last_k = max(options.keys())
                if ord(k) == ord(last_k) + 1:
                    valid_matches.append(m)
        if valid_matches:
            # Handle prefix text belonging to the previous option if the first match wasn't at pos 0
            prefix = line[: valid_matches[0].start()].strip()
            if prefix and current_key:
                options[current_key] = (options[current_key] + " " + prefix).strip()
            for idx, m in enumerate(valid_matches):
                key = m.group(1)
                start = m.end()
                end = valid_matches[idx + 1].start() if idx + 1 < len(valid_matches) else len(line)
                val = line[start:end].replace("\u3000", " ").strip()
                options[key] = val
                current_key = key
        elif current_key:
            options[current_key] = (options[current_key] + " " + line.replace("\u3000", " ").strip()).strip()
    # Format option values
    return {k: format_rich_text(v) for k, v in options.items()}


def parse_block_items(lines, q_type, sub_type, ch_num, id_prefix, section_note=""):
    """Parse numbered questions and their 【答案】/【参考答案】 inside a section."""
    items = []
    # Split into raw question chunks by lines starting with number + ．
    chunks = []
    cur = None
    for raw in lines:
        s = raw.rstrip()
        st = s.strip()
        if not st:
            if cur is not None:
                cur.append("")
            continue
        m = Q_START_RE.match(st)
        # Inside a question's answer (multi-line short/essay), lines like "1．" might appear rarely;
        # only start a new question if either no current question, or current question already has an answer
        # AND the number matches expected next (or is strictly greater than prev num).
        if m:
            num = int(m.group(1))
            if cur is None:
                cur = [s]
                chunks.append((num, cur))
                continue
            has_ans = any(ANS_MARKER_RE.match(x.strip()) for x in cur)
            prev_num = chunks[-1][0]
            if has_ans and num == prev_num + 1:
                cur = [s]
                chunks.append((num, cur))
                continue
            elif has_ans and num > prev_num and q_type != "essay" and q_type != "short":
                cur = [s]
                chunks.append((num, cur))
                continue
            elif not has_ans and q_type == "mcq" and num == prev_num + 1:
                # Shouldn't happen, but guard against losing a question missing an answer marker
                cur = [s]
                chunks.append((num, cur))
                continue
        if cur is not None:
            cur.append(s)

    type_code = {
        ("mcq", "A1"): "mcq",
        ("mcq", "X"): "x",
        ("term", "名词解释"): "term",
        ("blank", "填空题"): "blank",
        ("judge", "判断改错"): "judge",
        ("short", "简答题"): "short",
        ("essay", "论述题"): "essay",
    }[(q_type, sub_type)]

    for num, chunk_lines in chunks:
        # Find answer marker
        ans_idx = None
        ans_inline = ""
        for i, line in enumerate(chunk_lines):
            m = ANS_MARKER_RE.match(line.strip())
            if m:
                ans_idx = i
                ans_inline = m.group(1).strip()
                break

        q_lines = chunk_lines[:ans_idx] if ans_idx is not None else chunk_lines
        raw_a_lines = ([ans_inline] + chunk_lines[ans_idx + 1 :]) if ans_idx is not None else []
        a_lines = []
        note_lines = []
        for x in raw_a_lines:
            st = x.strip()
            if st.startswith("（注：") or st.startswith("(注："):
                note_lines.append(st.strip("（）()"))
            else:
                a_lines.append(st)

        # Strip leading question number from first line
        if q_lines:
            first_m = Q_START_RE.match(q_lines[0].strip())
            if first_m:
                q_lines = [first_m.group(2)] + q_lines[1:]

        answer_raw = "\n".join(a_lines).strip()
        answer_raw = re.sub(r"\n{3,}", "\n\n", answer_raw)
        explanation_raw = "\n".join(note_lines).strip()

        missing_answer = False
        if not answer_raw or answer_raw in ("（原书未提供）", "(原书未提供)", "原书未提供"):
            missing_answer = True
            answer_raw = "原书未提供参考答案"

        record = {
            "id": f"{id_prefix}-{type_code}-{num:03d}",
            "chapter": ch_num,
            "type": q_type,
            "subType": sub_type,
            "num": num,
        }
        if explanation_raw:
            record["explanation"] = format_rich_text(explanation_raw)

        if q_type == "mcq":
            # Separate stem lines and option lines
            opt_start = None
            for i, line in enumerate(q_lines):
                st = line.strip()
                if re.match(r"^A[．\.、]\s*", st):
                    opt_start = i
                    break
            stem_lines = q_lines[:opt_start] if opt_start is not None else q_lines
            opt_lines = q_lines[opt_start:] if opt_start is not None else []
            stem = " ".join(x.replace("\u3000", " ").strip() for x in stem_lines if x.strip())
            stem = re.sub(r"\s+", " ", stem).strip()
            options = parse_options(opt_lines)
            ans_clean = re.sub(r"[^A-Ha-h]", "", answer_raw).upper()
            # Sort multi-select letters canonically
            if sub_type == "X":
                ans_clean = "".join(sorted(set(ans_clean)))
            record["stem"] = format_rich_text(stem)
            record["options"] = options
            record["answer"] = ans_clean
            record["groupPrompt"] = ""
            if missing_answer or not ans_clean:
                record["missingAnswer"] = True
            # Sanity warnings
            if not options or len(options) < 2:
                print(f"[WARN] {record['id']} has {len(options)} options: {stem[:60]}", file=sys.stderr)
            if ans_clean:
                bad_letters = [ch for ch in ans_clean if ch not in options]
                if bad_letters:
                    print(f"[WARN] {record['id']} answer {ans_clean} not in options {list(options.keys())}", file=sys.stderr)
            else:
                print(f"[WARN] {record['id']} empty MCQ answer (raw={answer_raw!r})", file=sys.stderr)
        else:
            stem = "\n".join(x.replace("\u3000", " ").strip() for x in q_lines).strip()
            stem = re.sub(r"\n{2,}", "\n", stem)
            if q_type == "term":
                stem, answer_raw = convert_term_to_english(record["id"], stem, answer_raw, missing_answer)
            # Clean trailing/leading redundant whitespace around blanks
            record["stem"] = format_rich_text(stem)
            record["answer"] = format_rich_text(answer_raw)
            if missing_answer:
                record["missingAnswer"] = True

        items.append(record)

    return items


def parse_chapter_file(path: Path, ch_num: int, title: str):
    txt = path.read_text(encoding="utf-8")
    lines = txt.splitlines()
    sections = []
    cur_kind = None
    cur_lines = []
    cur_note = ""

    for line in lines[1:]:
        st = line.strip()
        if st.startswith("【说明】"):
            continue
        m = SECTION_HEAD_RE.match(st)
        if m:
            kind = parse_section_kind(m.group(1))
            if kind:
                if cur_kind is not None:
                    sections.append((cur_kind, cur_lines, cur_note))
                cur_kind = kind
                cur_lines = []
                cur_note = m.group(1)
                continue
        if cur_kind is not None:
            cur_lines.append(line)

    if cur_kind is not None:
        sections.append((cur_kind, cur_lines, cur_note))

    questions = []
    for (q_type, sub_type), sec_lines, note in sections:
        questions.extend(parse_block_items(sec_lines, q_type, sub_type, ch_num, f"ch{ch_num:02d}", note))
    return questions


def parse_mock_file(path: Path, start_ch_num: int):
    txt = path.read_text(encoding="utf-8")
    lines = txt.splitlines()
    mocks = []
    cur_mock = None
    cur_kind = None
    cur_lines = []
    cur_note = ""

    def flush_section():
        nonlocal cur_kind, cur_lines, cur_note
        if cur_mock is not None and cur_kind is not None:
            cur_mock["sections"].append((cur_kind, cur_lines, cur_note))
        cur_kind = None
        cur_lines = []
        cur_note = ""

    for line in lines:
        st = line.strip()
        mm = MOCK_HEAD_RE.match(st)
        if mm:
            flush_section()
            mock_name = mm.group(1)
            mock_diff = mm.group(2)
            full_title = f"{mock_name}（{mock_diff}）" if mock_diff else mock_name
            cur_mock = {"title": full_title, "sections": []}
            mocks.append(cur_mock)
            continue
        if cur_mock is None:
            continue
        sm = SECTION_HEAD_RE.match(st)
        if sm:
            kind = parse_section_kind(sm.group(1))
            if kind:
                flush_section()
                cur_kind = kind
                cur_note = sm.group(1)
                continue
        if cur_kind is not None:
            cur_lines.append(line)
    flush_section()

    chapters = []
    questions = []
    for idx, mock in enumerate(mocks):
        ch_num = start_ch_num + idx
        qs = []
        for (q_type, sub_type), sec_lines, note in mock["sections"]:
            qs.extend(parse_block_items(sec_lines, q_type, sub_type, ch_num, f"mock{idx + 1}", note))
        chapters.append((ch_num, mock["title"], qs))
        questions.extend(qs)
    return chapters, questions


def build_counts(qs):
    c = Counter(q["type"] for q in qs)
    sc = Counter(q["subType"] for q in qs)
    return {
        "mcq": c["mcq"],
        "a1": sc["A1"],
        "x": sc["X"],
        "term": c["term"],
        "blank": c["blank"],
        "judge": c["judge"],
        "short": c["short"],
        "essay": c["essay"],
        "missing": sum(1 for q in qs if q.get("missingAnswer")),
        "total": len(qs),
    }


def main():
    if len(sys.argv) < 2:
        print("Usage: parse_immunology.py <分章TXT-dir> [output-js]", file=sys.stderr)
        sys.exit(1)

    src_dir = Path(sys.argv[1])
    out_path = Path(sys.argv[2]) if len(sys.argv) >= 3 else Path("immunology/data/questions.js")

    chapter_files = []
    mock_file = None
    for p in sorted(src_dir.glob("*.txt")):
        m = CHAPTER_FILE_RE.match(p.name)
        if m:
            chapter_files.append((int(m.group(1)), p))
        elif "模拟试题" in p.name:
            mock_file = p

    chapter_files.sort(key=lambda x: x[0])
    assert len(chapter_files) == 20, f"Expected 20 chapter files, got {len(chapter_files)}"
    assert mock_file is not None, "Mock exam file not found"

    chapters = []
    all_questions = []

    for ch_num, p in chapter_files:
        raw_title = normalize_text(p.read_text(encoding="utf-8").splitlines()[0])
        qs = parse_chapter_file(p, ch_num, raw_title)
        chapters.append({
            "chapter": ch_num,
            "title": raw_title,
            "part": 1,
            "partTitle": "章节习题",
            "counts": build_counts(qs),
        })
        all_questions.extend(qs)

    mock_chapters, mock_qs = parse_mock_file(mock_file, 21)
    for ch_num, title, qs in mock_chapters:
        chapters.append({
            "chapter": ch_num,
            "title": title,
            "part": 2,
            "partTitle": "模拟试题",
            "counts": build_counts(qs),
        })
    all_questions.extend(mock_qs)

    # Ensure unique IDs
    ids = [q["id"] for q in all_questions]
    dupes = [k for k, v in Counter(ids).items() if v > 1]
    assert not dupes, f"Duplicate question IDs: {dupes[:10]}"

    meta = {
        "title": "医学免疫学学习指导与习题集",
        "totalChapters": len(chapters),
        "totalQuestions": len(all_questions),
        "counts": build_counts(all_questions),
    }

    data = {
        "meta": meta,
        "chapters": chapters,
        "questions": all_questions,
    }

    out_path.parent.mkdir(parents=True, exist_ok=True)
    payload = "window.IMMUNOLOGY_DATA = " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n"
    out_path.write_text(payload, encoding="utf-8")

    print(f"Wrote {out_path} ({len(payload.encode('utf-8')):,} bytes)")
    print("META:", json.dumps(meta, ensure_ascii=False, indent=2))
    print("\nCHAPTER SUMMARY:")
    for ch in chapters:
        ct = ch["counts"]
        print(f"  ch{ch['chapter']:02d} [{ch['partTitle']}] {ch['title']}: total={ct['total']} (A1={ct['a1']} X={ct['x']} 填空={ct['blank']} 判断={ct['judge']} 名解={ct['term']} 简答={ct['short']} 论述={ct['essay']} 缺答={ct['missing']})")


if __name__ == "__main__":
    main()

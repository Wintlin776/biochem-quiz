#!/usr/bin/env python3
"""Convert the Human Anatomy subject from the local quiz HTML into anatomy/data/questions.js.

Usage:
  python3 scripts/parse_anatomy.py <path-to-quiz-html> [output-js-path]

The source HTML stores window.QUIZ_BANK with per-subject question arrays. This
script normalizes the anatomy subject to the shared quiz schema used by app.js
(mcq with A1/X/判断题 subTypes, blank, short) and repairs a handful of source
questions whose option labels were duplicated or concatenated by OCR.
"""

import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT = ROOT / "anatomy" / "data" / "questions.js"

PART_TITLES = {
    "Unit 1": "Unit 1 · 绪论与骨关节",
    "Unit 2": "Unit 2 · 下肢",
    "Unit 3": "Unit 3 · 上肢与乳腺",
    "Unit 4": "Unit 4 · 胸部",
    "Unit 5": "Unit 5 · 腹部",
    "Unit 6": "Unit 6 · 盆部与会阴",
    "综合": "综合 · 病例与跨区整合",
}

# Source questions with duplicated option keys / concatenated option blocks.
# Each entry maps question id -> (option slice/merge instructions, corrected answer).
# "keys" gives the new sequential label for each retained option; "merge" appends
# one option's text into another before relabeling.
OPTION_FIXES = {
    "ana-752d3dfba2-0": {"keep": [0, 1, 2, 3, 4], "answer": "E"},
    "ana-6ded421435-0": {"keep": [0, 1, 2, 3, 4], "answer": "C"},
    "ana-07be7184b9-0": {"keep": [0, 1, 2, 3, 4], "answer": "C"},
    "ana-26019d0df9-0": {"keep": [0, 1, 2], "answer": "B"},
    "ana-38ba6d2e65-0": {"keep": [0, 1, 2, 3], "answer": "C"},
    "ana-563026e50b-0": {"keep": [0, 1, 2, 3], "answer": "B"},
    "ana-43cb12208c-0": {"keep": [0, 1, 2, 3], "answer": "A"},
    "ana-1fd01537d5-0": {"keep": [0, 1, 2, 3, 4], "answer": "D"},
    "ana-42ca1f8198-0": {"keep": [0, 1, 2, 3, 4], "answer": "ADE"},
    "ana-b66e95db57-0": {"keep": [0, 1, 2, 3, 4], "merge": {3: 4}, "answer": "ABDE"},
    "ana-5b919ae2f8-0": {"keep": [0, 1, 2, 3], "answer": "A"},
}

# Single-choice question whose source answer contains two letters; it is a
# multiple-response item.
TYPE_FIXES = {
    "ana-3eb6720121-0": "multi",
}

# Head & neck questions excluded per the 2026 autumn syllabus (which removed
# the spine/back, neck and head units). These were mixed into other chapters
# by the legacy dual-language question bank.
HEAD_NECK_EXCLUDE = {
    # Chapter 1: skull, cranial fossae, cervical vertebrae, neck vessels/nerves,
    # ear, eye, nasal/oral cavity, salivary glands, meninges
    "ana-e31a4d6f9d-0", "ana-7e8a5d3042-0", "ana-4ed750c187-0",
    "ana-4e3e8d66d0-0", "ana-90c137fdb2-0", "ana-4e28426607-0",
    "ana-08d2a08b80-0", "ana-0260e15e82-0", "ana-e335cf1577-0",
    "ana-2513bceecb-0", "ana-474660be05-0", "ana-34a4b1545c-0",
    "ana-880e74b661-0", "ana-804d0f4515-0", "ana-e24e4d7e8c-0",
    "ana-76a4667dc0-0", "ana-6f224bd870-0", "ana-ea34deb639-0",
    "ana-0f633c6f33-0", "ana-fcaa1ad010-0", "ana-7054743693-0",
    "ana-1c3302491c-0", "ana-eeeb8636d3-0", "ana-32ccb5e710-0",
    "ana-1ed3f53650-0",
    # Chapter 2: temporomandibular joint, laryngeal cartilages
    "ana-f728fc10c1-0", "ana-d3ea89b2cb-0",
    # Chapter 9: masticatory muscles
    "ana-0104e1bf17-0", "ana-60ee5fc8c7-0", "ana-de09c8609c-0",
    # Chapter 11: paranasal sinuses, nasal meatuses, larynx
    "ana-801d7be612-0", "ana-8e8b731cf8-0", "ana-1584c00c63-0",
    "ana-7bb0409044-0", "ana-900cb8c0ca-0", "ana-81c0ac7642-0",
    "ana-e36f7dcfac-0", "ana-56aaaca02e-0", "ana-1966469b94-0",
    "ana-0bf829300a-0", "ana-c8c62a6485-0", "ana-b79b5cdddd-0",
    "ana-6a5aec47fb-0", "ana-8141da1fe7-0", "ana-1cf374d26b-0",
    "ana-26019d0df9-0", "ana-38ba6d2e65-0", "ana-35884777db-0",
    # Chapter 15: oral cavity, tongue, pharynx, salivary glands, teeth
    "ana-f47d6775f0-0", "ana-2848c7e993-0", "ana-e7c720eca0-0",
    "ana-438dc2f2c9-0", "ana-0164a51802-0", "ana-47e4eb5dc0-0",
    "ana-3838b64ce1-0", "ana-69ff1a45df-0", "ana-7c714652cf-0",
    "ana-b1780dc7ad-0",
}


def load_bank(path: Path):
    text = path.read_text(encoding="utf-8")
    match = re.search(r"window\.QUIZ_BANK\s*=\s*(\{.*?\});\s*\n", text, re.S)
    if not match:
        raise ValueError("window.QUIZ_BANK not found in " + str(path))
    return json.loads(match.group(1))


def normalize_options(q):
    opts = q.get("options") or []
    fix = OPTION_FIXES.get(q["id"])
    if fix:
        texts = [str(o.get("text", "")) for o in opts]
        for dst, src in fix.get("merge", {}).items():
            texts[dst] = (texts[dst].rstrip() + " " + texts[src].lstrip()).strip()
        kept = [texts[i] for i in fix["keep"]]
        options = {chr(65 + i): t for i, t in enumerate(kept)}
        answer = fix["answer"]
        return options, answer
    options = {str(o.get("key", "")).strip(): str(o.get("text", "")) for o in opts}
    answer = str(q.get("answer", "")).strip()
    return options, answer


def convert(src_question):
    qid = src_question["id"]
    src_type = TYPE_FIXES.get(qid, src_question["type"])
    options, answer = normalize_options(src_question)
    explain = str(src_question.get("explain") or "").strip()
    stem = str(src_question.get("stem") or "").strip()

    if src_type == "single":
        q_type, sub_type = "mcq", "A1"
        answer = "".join(sorted(set(answer)))
    elif src_type == "multi":
        q_type, sub_type = "mcq", "X"
        answer = "".join(sorted(set(answer)))
    elif src_type == "judge":
        q_type, sub_type = "mcq", "判断题"
        options = {"A": "True", "B": "False"}
        answer = "A" if answer.upper() == "T" else "B"
    elif src_type == "blank":
        q_type, sub_type = "blank", "填空"
        options = {}
    elif src_type == "short":
        q_type, sub_type = "short", "简答"
        options = {}
    else:
        raise ValueError(f"Unknown question type {src_type!r} for {qid}")

    if explain == answer:
        explain = ""
    out = {
        "id": qid,
        "chapter": int(src_question["chapter"]),
        "type": q_type,
        "subType": sub_type,
        "num": 0,  # filled per chapter after conversion
        "stem": stem,
    }
    if options:
        out["options"] = options
    out["answer"] = answer
    if explain:
        out["explanation"] = explain
    return out


def main():
    if len(sys.argv) < 2:
        print("Usage: parse_anatomy.py <path-to-quiz-html> [output-js]", file=sys.stderr)
        sys.exit(1)
    src_path = Path(sys.argv[1])
    out_path = Path(sys.argv[2]) if len(sys.argv) >= 3 else DEFAULT_OUT

    bank = load_bank(src_path)
    anatomy = next(s for s in bank["subjects"] if s["subject"] == "anatomy")

    questions = [convert(q) for q in anatomy["questions"] if q["id"] not in HEAD_NECK_EXCLUDE]
    counters = Counter()
    for q in questions:
        counters[q["type"]] += 1
        counters[q["subType"].lower() if q["subType"] == "X" else q["subType"]] += 1
    counters["total"] = len(questions)

    per_chapter = Counter(q["chapter"] for q in questions)
    chapter_counts = {}
    for q in questions:
        c = chapter_counts.setdefault(q["chapter"], Counter())
        c[q["type"]] += 1
        c[q["subType"].lower() if q["subType"] == "X" else q["subType"]] += 1
        c["total"] += 1

    chapters = []
    for src_ch in anatomy["chapters"]:
        num = int(src_ch["id"])
        group = src_ch.get("group", "")
        part = ["Unit 1", "Unit 2", "Unit 3", "Unit 4", "Unit 5", "Unit 6", "综合"].index(group) + 1
        cnt = chapter_counts.get(num, Counter())
        chapters.append({
            "chapter": num,
            "title": src_ch["title"],
            "titleEn": src_ch.get("en", ""),
            "part": part,
            "partTitle": PART_TITLES[group],
            "counts": {
                "mcq": cnt["mcq"],
                "a1": cnt["A1"],
                "x": cnt["x"],
                "judge": cnt["判断题"],
                "blank": cnt["blank"],
                "short": cnt["short"],
                "total": cnt["total"],
            },
        })

    # Stable 1-based question numbers within each chapter.
    seq = Counter()
    for q in questions:
        seq[q["chapter"]] += 1
        q["num"] = seq[q["chapter"]]

    # Sanity checks before writing.
    assert len(chapters) == len(anatomy["chapters"])
    assert sum(per_chapter.values()) == len(questions)
    for q in questions:
        if q["type"] == "mcq":
            assert q["answer"] and set(q["answer"]).issubset(q["options"].keys()), (q["id"], q["answer"])
            if q["subType"] in ("A1", "判断题"):
                assert len(q["answer"]) == 1, (q["id"], q["answer"])

    data = {
        "meta": {
            "title": "人体解剖学（全英）",
            "totalChapters": len(chapters),
            "totalQuestions": len(questions),
            "counts": {
                "mcq": counters["mcq"],
                "a1": counters["A1"],
                "x": counters["x"],
                "judge": counters["判断题"],
                "blank": counters["blank"],
                "short": counters["short"],
                "total": counters["total"],
            },
        },
        "chapters": chapters,
        "questions": questions,
    }
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(
        "window.ANATOMY_DATA = " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n",
        encoding="utf-8",
    )
    print(f"Wrote {out_path} ({len(questions)} questions, {len(chapters)} chapters)")
    print("Counts:", json.dumps(data["meta"]["counts"], ensure_ascii=False))


if __name__ == "__main__":
    main()

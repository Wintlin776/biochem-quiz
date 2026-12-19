#!/usr/bin/env python3
import os
import re
import json
from collections import Counter

BASE_DIR = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
RAW_DIR = os.path.join(BASE_DIR, "data", "raw")
SHARD_IN = os.path.join(BASE_DIR, "data", "shard_in")
SHARD_OUT = os.path.join(BASE_DIR, "data", "shard_out")
CH_DIR = os.path.join(BASE_DIR, "data", "chapters")
OUT_JS = os.path.join(BASE_DIR, "data", "questions.js")
os.makedirs(CH_DIR, exist_ok=True)

OCR_BAD_PATTERNS = [
    (r"\bIRNA\b", "IRNA (likely tRNA/rRNA)"),
    (r"\b1RNA\b", "1RNA (likely tRNA)"),
    (r"\bLRNA\b", "LRNA (likely tRNA)"),
    (r"肮蛋白", "肮蛋白 (should be 朊蛋白)"),
    (r"V-连接", "V-连接 (should be N-连接)"),
    (r"0-连接", "0-连接 (should be O-连接)"),
    (r"8-氨基", "8-氨基 (should be ε-氨基)"),
    (r"NAD4", "NAD4 (should be NAD+)"),
    (r"Zn24", "Zn24 (should be Zn2+)"),
    (r"Vmu\b", "Vmu (should be Vmax)"),
    (r"Vma\b", "Vma (should be Vmax)"),
    (r"二叶草结构", "二叶草结构 (should be 三叶草结构)"),
    (r"---\s*PAGE\s+\d+\s*---", "leaked PAGE marker"),
    (r"第一篇\s*生物分子结构与功能", "leaked part header 1"),
    (r"第二篇\s*代谢及其调节", "leaked part header 2"),
    (r"第三篇\s*分子生物学", "leaked part header 3"),
    (r"第四篇\s*医学专题", "leaked part header 4"),
]

def main():
    with open(os.path.join(SHARD_IN, "manifest.json"), "r", encoding="utf-8") as f:
        manifest = json.load(f)
    with open(os.path.join(RAW_DIR, "chapters_meta.json"), "r", encoding="utf-8") as f:
        meta_list = json.load(f)
    meta_by_ch = {m["chapter"]: m for m in meta_list}

    by_ch = {m["chapter"]: [] for m in meta_list}
    missing_shards = []

    for m in manifest:
        op = m["outPath"]
        if not os.path.exists(op):
            missing_shards.append(m["shardId"])
            continue
        with open(op, "r", encoding="utf-8") as f:
            d = json.load(f)
        qs = d.get("questions", [])
        if len(qs) != m["count"]:
            print(f"ERROR shard {m['shardId']}: expected {m['count']} Qs, got {len(qs)}")
        by_ch[m["chapter"]].extend(qs)

    if missing_shards:
        print(f"FATAL: Missing {len(missing_shards)} shards: {missing_shards}")
        raise SystemExit(1)

    all_questions = []
    chapters_out = []
    seen_ids = set()
    errors = []
    ocr_warnings = []

    print(f"{'Ch':>3} | {'Term':>4} {'A1':>4} {'A2':>4} {'B1':>4} {'Short':>5} {'Tot':>5} | {'Recov':>5} | Status")
    print("-" * 78)

    for ch in range(1, 28):
        m = meta_by_ch[ch]
        qs = by_ch[ch]
        type_order = {"term": 0, "mcq": 1, "short": 2}
        qs.sort(key=lambda q: (type_order.get(q["type"], 9), q["num"]))

        c_term = c_a1 = c_a2 = c_b1 = c_short = c_recov = 0
        term_nums, mcq_nums, short_nums = [], [], []
        ch_errs = 0

        for q in qs:
            qid = q.get("id", "")
            if not qid or qid in seen_ids:
                errors.append(f"Ch{ch:02d}: duplicate/empty id '{qid}'")
                ch_errs += 1
            seen_ids.add(qid)

            qt = q.get("type")
            if qt == "term":
                c_term += 1
                term_nums.append(q["num"])
            elif qt == "short":
                c_short += 1
                short_nums.append(q["num"])
            elif qt == "mcq":
                mcq_nums.append(q["num"])
                st = q.get("subType", "")
                if st == "A1": c_a1 += 1
                elif st == "A2": c_a2 += 1
                elif st == "B1": c_b1 += 1
                else:
                    errors.append(f"{qid}: invalid subType '{st}'")
                    ch_errs += 1
                opts = q.get("options", {})
                if not isinstance(opts, dict) or len(opts) < 4:
                    errors.append(f"{qid}: bad options count ({len(opts) if isinstance(opts, dict) else 'not dict'})")
                    ch_errs += 1
                if ch == 5 and st == "B1" and len(opts) < 7:
                    errors.append(f"{qid}: Ch05 B1 expected 7 options A-G, got {list(opts.keys())}")
                    ch_errs += 1
                ans = str(q.get("answer", "")).strip().upper()
                q["answer"] = ans
                if len(ans) != 1 or ans not in opts:
                    errors.append(f"{qid}: invalid answer '{ans}' not in {list(opts.keys())}")
                    ch_errs += 1
                if q.get("answerRecovered"):
                    c_recov += 1
            else:
                errors.append(f"{qid}: invalid type '{qt}'")
                ch_errs += 1

            # Check non-empty stem, answer, explanation
            if not str(q.get("stem", "")).strip():
                errors.append(f"{qid}: empty stem")
                ch_errs += 1
            if not str(q.get("answer", "")).strip():
                errors.append(f"{qid}: empty answer")
                ch_errs += 1
            exp = str(q.get("explanation", "")).strip()
            if len(exp) < 12:
                errors.append(f"{qid}: explanation too short ({len(exp)} chars): '{exp}'")
                ch_errs += 1

            # Check images exist
            for img in q.get("images", []) or []:
                img_abs = os.path.join(BASE_DIR, img)
                if not os.path.exists(img_abs) or os.path.getsize(img_abs) < 1000:
                    errors.append(f"{qid}: missing/small image '{img}'")
                    ch_errs += 1

            # Check OCR residuals
            blob = " ".join([
                str(q.get("stem", "")),
                str(q.get("answer", "")),
                " ".join(str(v) for v in (q.get("options") or {}).values()) if isinstance(q.get("options"), dict) else "",
            ])
            for pat, label in OCR_BAD_PATTERNS:
                if re.search(pat, blob):
                    ocr_warnings.append(f"{qid}: {label}")

        # Number continuity
        if term_nums != list(range(1, len(term_nums) + 1)):
            errors.append(f"Ch{ch:02d} term nums gap: {term_nums}")
            ch_errs += 1
        if mcq_nums != list(range(1, len(mcq_nums) + 1)):
            miss = sorted(set(range(1, max(mcq_nums, default=0) + 1)) - set(mcq_nums))
            errors.append(f"Ch{ch:02d} mcq nums gap: miss={miss} dups={[x for x,c in Counter(mcq_nums).items() if c>1]}")
            ch_errs += 1
        if short_nums != list(range(1, len(short_nums) + 1)):
            errors.append(f"Ch{ch:02d} short nums gap: {short_nums}")
            ch_errs += 1

        ch_obj = {
            "chapter": ch,
            "part": m["part"],
            "partTitle": m["partTitle"],
            "title": m["title"],
            "counts": {
                "term": c_term,
                "a1": c_a1,
                "a2": c_a2,
                "b1": c_b1,
                "mcq": c_a1 + c_a2 + c_b1,
                "short": c_short,
                "total": len(qs),
                "recovered": c_recov,
            },
            "questions": qs,
        }
        with open(os.path.join(CH_DIR, f"ch{ch:02d}.json"), "w", encoding="utf-8") as f:
            json.dump(ch_obj, f, ensure_ascii=False, indent=2)

        chapters_out.append({
            "chapter": ch,
            "part": m["part"],
            "partTitle": m["partTitle"],
            "title": m["title"],
            "counts": ch_obj["counts"],
        })
        all_questions.extend(qs)
        print(f"C{ch:02d} | {c_term:4d} {c_a1:4d} {c_a2:4d} {c_b1:4d} {c_short:5d} {len(qs):5d} | {c_recov:5d} | {'OK' if ch_errs == 0 else f'{ch_errs} ERR'}")

    print("-" * 78)
    tot_term = sum(c["counts"]["term"] for c in chapters_out)
    tot_a1 = sum(c["counts"]["a1"] for c in chapters_out)
    tot_a2 = sum(c["counts"]["a2"] for c in chapters_out)
    tot_b1 = sum(c["counts"]["b1"] for c in chapters_out)
    tot_short = sum(c["counts"]["short"] for c in chapters_out)
    tot_recov = sum(c["counts"]["recovered"] for c in chapters_out)
    print(f"TOT | {tot_term:4d} {tot_a1:4d} {tot_a2:4d} {tot_b1:4d} {tot_short:5d} {len(all_questions):5d} | {tot_recov:5d} |")

    # Check special questions
    qmap = {q["id"]: q for q in all_questions}
    for sp_id, desc, chk in [
        ("ch02-a1-021", "Ch02 Q21 Michaelis-Menten", lambda q: "frac" in str(q["options"].get("C", "")) and q["answer"] == "C"),
        ("ch09-a2-134", "Ch09 Q134 Table 9-9", lambda q: "<table" in q["stem"] and len(q["options"]) == 5),
        ("ch15-short-009", "Ch15 Q9 Fig 15-1", lambda q: "assets/fig15_1.png" in (q.get("images") or [])),
        ("ch17-a2-073", "Ch17 Q73 Fig 17-2", lambda q: "assets/fig17_2.png" in (q.get("images") or [])),
    ]:
        q = qmap.get(sp_id)
        if not q or not chk(q):
            errors.append(f"Special check FAILED for {desc} ({sp_id})")
        else:
            print(f"SPECIAL OK: {desc}")

    print(f"\nErrors: {len(errors)}")
    for e in errors[:40]:
        print("  ERR:", e)
    print(f"OCR warnings: {len(ocr_warnings)}")
    for w in ocr_warnings[:40]:
        print("  OCR:", w)

    # Always write questions.js if errors == 0 (or write anyway with flag? No, only clean build)
    bundle = {
        "meta": {
            "title": "生物化学与分子生物学学习指导与习题集（第2版）",
            "subtitle": "全书 27 章完整习题库 · 附精析与记忆复习",
            "editor": "张晓伟 主编 · 人民卫生出版社",
            "totalChapters": len(chapters_out),
            "totalQuestions": len(all_questions),
            "counts": {
                "term": tot_term,
                "a1": tot_a1,
                "a2": tot_a2,
                "b1": tot_b1,
                "mcq": tot_a1 + tot_a2 + tot_b1,
                "short": tot_short,
                "recovered": tot_recov,
            },
        },
        "chapters": chapters_out,
        "questions": all_questions,
    }
    with open(OUT_JS, "w", encoding="utf-8") as f:
        f.write("window.BIOCHEM_DATA = ")
        json.dump(bundle, f, ensure_ascii=False, separators=(",", ":"))
        f.write(";\n")
    size_mb = os.path.getsize(OUT_JS) / (1024 * 1024)
    print(f"\nWrote {OUT_JS} ({size_mb:.2f} MB)")

    if errors:
        raise SystemExit(2)

if __name__ == "__main__":
    main()

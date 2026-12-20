#!/usr/bin/env python3
import glob
import json
import os

BASE_DIR = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
CH_DIR = os.path.join(BASE_DIR, "data", "chapters")
IN_DIR = os.path.join(BASE_DIR, "data", "i18n_in")
OUT_DIR = os.path.join(BASE_DIR, "data", "i18n_out")
OUT_JS = os.path.join(BASE_DIR, "data", "questions.js")

def main():
    with open(os.path.join(IN_DIR, "manifest.json"), "r", encoding="utf-8") as f:
        manifest = json.load(f)

    translations = {}
    missing_shards = []
    for m in manifest:
        op = m["outPath"]
        if not os.path.exists(op):
            missing_shards.append(m["shardId"])
            continue
        with open(op, "r", encoding="utf-8") as f:
            d = json.load(f)
        if not isinstance(d, dict):
            raise SystemExit(f"Shard {m['shardId']} output is not a JSON object")
        for qid, tr in d.items():
            translations[qid] = tr

    if missing_shards:
        raise SystemExit(f"Missing {len(missing_shards)} shards: {missing_shards}")

    files = sorted(glob.glob(os.path.join(CH_DIR, "ch*.json")))
    if len(files) != 27:
        raise SystemExit(f"Expected 27 chapter files, got {len(files)}")

    chapters_out = []
    all_questions = []
    errors = []
    mcq_total = mcq_ok = subj_total = subj_ok = stem_ok = 0

    for fpath in files:
        with open(fpath, "r", encoding="utf-8") as f:
            ch_data = json.load(f)
        for q in ch_data["questions"]:
            qid = q["id"]
            tr = translations.get(qid)
            if not tr or not isinstance(tr, dict):
                errors.append(f"{qid}: missing translation object")
                continue

            stem_en = tr.get("stemEn")
            if isinstance(stem_en, str) and stem_en.strip():
                q["stemEn"] = stem_en.strip()
                stem_ok += 1
            else:
                errors.append(f"{qid}: missing/empty stemEn")

            if q["type"] == "mcq":
                mcq_total += 1
                oe = tr.get("optionsEn")
                expected_keys = set(q["options"].keys())
                if (
                    isinstance(oe, dict)
                    and set(oe.keys()) == expected_keys
                    and all(isinstance(v, str) and v.strip() for v in oe.values())
                ):
                    q["optionsEn"] = {k: oe[k].strip() for k in sorted(expected_keys)}
                    mcq_ok += 1
                else:
                    got_keys = sorted(oe.keys()) if isinstance(oe, dict) else type(oe).__name__
                    errors.append(f"{qid}: bad optionsEn (expected {sorted(expected_keys)}, got {got_keys})")
            else:
                subj_total += 1
                ans_en = tr.get("answerEn")
                if isinstance(ans_en, str) and ans_en.strip():
                    q["answerEn"] = ans_en.strip()
                    subj_ok += 1
                else:
                    errors.append(f"{qid}: missing/empty answerEn")

        if not errors:
            with open(fpath, "w", encoding="utf-8") as f:
                json.dump(ch_data, f, ensure_ascii=False, indent=2)

        chapters_out.append({
            "chapter": ch_data["chapter"],
            "part": ch_data["part"],
            "partTitle": ch_data["partTitle"],
            "title": ch_data["title"],
            "counts": ch_data["counts"],
        })
        all_questions.extend(ch_data["questions"])

    qmap = {q["id"]: q for q in all_questions}
    q21 = qmap.get("ch02-a1-021", {})
    if "frac" not in str((q21.get("optionsEn") or {}).get("C", "")):
        errors.append("ch02-a1-021: optionsEn.C lost .frac math markup")
    q134 = qmap.get("ch09-a2-134", {})
    if "<table" not in str(q134.get("stemEn", "")):
        errors.append("ch09-a2-134: stemEn lost <table> markup")

    print(f"Total questions: {len(all_questions)}")
    print(f"stemEn OK:    {stem_ok}/{len(all_questions)}")
    print(f"optionsEn OK: {mcq_ok}/{mcq_total}")
    print(f"answerEn OK:  {subj_ok}/{subj_total}")
    print(f"Errors: {len(errors)}")
    for e in errors[:30]:
        print("  ERR:", e)

    if errors:
        raise SystemExit(1)

    tot_term = sum(c["counts"]["term"] for c in chapters_out)
    tot_a1 = sum(c["counts"]["a1"] for c in chapters_out)
    tot_a2 = sum(c["counts"]["a2"] for c in chapters_out)
    tot_b1 = sum(c["counts"]["b1"] for c in chapters_out)
    tot_short = sum(c["counts"]["short"] for c in chapters_out)
    tot_recov = sum(c["counts"]["recovered"] for c in chapters_out)

    bundle = {
        "meta": {
            "title": "生物化学与分子生物学学习指导与习题集（第2版）",
            "subtitle": "全书 27 章完整习题库 · 中英双语 · 附精析与记忆复习",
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
    print(f"Wrote {OUT_JS} ({size_mb:.2f} MB)")

if __name__ == "__main__":
    main()

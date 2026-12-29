#!/usr/bin/env python3
"""Build the anatomy course data bundle from the canonical 21-chapter skeleton.

Usage:
  python3 scripts/build_anatomy.py                 # empty skeleton (0 questions)
  python3 scripts/build_anatomy.py <bank.json>     # import the rebuilt bank

Chapter names, English titles and part assignments are preserved from the
previous anatomy course. Output follows the shared quiz schema used by the
other courses:
  anatomy/data/questions.js  (window.ANATOMY_DATA = { meta, chapters, questions })
  anatomy/data/manifest.json
  anatomy/data/shards/ch01.json ... ch21.json
"""

import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "anatomy" / "data"
GLOBAL_KEY = "ANATOMY_DATA"

# Canonical 21-chapter skeleton (names and parts unchanged from the old bank).
CHAPTER_SPECS = [
    (1, "绪论、解剖学术语与骨学", "Introduction, Anatomical Terminology and Bones", 1, "Unit 1 · 绪论与骨关节"),
    (2, "关节", "Joints", 1, "Unit 1 · 绪论与骨关节"),
    (3, "下肢浅层结构", "Superficial Structures of the Lower Limb", 2, "Unit 2 · 下肢"),
    (4, "股前内侧区", "Anterior and Medial Thigh", 2, "Unit 2 · 下肢"),
    (5, "臀区与股后区", "Gluteal Region and Posterior Thigh", 2, "Unit 2 · 下肢"),
    (6, "腘窝、小腿与足", "Popliteal Fossa, Leg and Foot", 2, "Unit 2 · 下肢"),
    (7, "上肢浅层与乳腺", "Superficial Upper Limb and the Breast", 3, "Unit 3 · 上肢与乳腺"),
    (8, "腋窝与臂丛", "Axilla and Brachial Plexus", 3, "Unit 3 · 上肢与乳腺"),
    (9, "肩胛区、背与臂", "Scapular Region, Back and Arm", 3, "Unit 3 · 上肢与乳腺"),
    (10, "前臂与手", "Forearm and Hand", 3, "Unit 3 · 上肢与乳腺"),
    (11, "胸廓与胸壁", "Thoracic Cage and Thoracic Wall", 4, "Unit 4 · 胸部"),
    (12, "胸膜与肺", "Pleura and Lungs", 4, "Unit 4 · 胸部"),
    (13, "心与心包", "Heart and Pericardium", 4, "Unit 4 · 胸部"),
    (14, "上纵隔与后纵隔", "Superior and Posterior Mediastinum", 4, "Unit 4 · 胸部"),
    (15, "腹前外侧壁与腹股沟区", "Anterolateral Abdominal Wall and Inguinal Region", 5, "Unit 5 · 腹部"),
    (16, "腹膜与腹膜腔", "Peritoneum and the Peritoneal Cavity", 5, "Unit 5 · 腹部"),
    (17, "结肠上区一：胃、十二指肠、脾", "Supracolic Compartment I: Stomach, Duodenum, Spleen", 5, "Unit 5 · 腹部"),
    (18, "结肠上区二：肝、胆道、胰", "Supracolic Compartment II: Liver, Biliary Tract, Pancreas", 5, "Unit 5 · 腹部"),
    (19, "结肠下区与腹后壁", "Infracolic Compartment and Posterior Abdominal Wall", 5, "Unit 5 · 腹部"),
    (20, "盆部与会阴", "Pelvis and Perineum", 6, "Unit 6 · 盆部与会阴"),
    (21, "综合病例与跨区整合", "Integrated Clinical Cases", 7, "综合 · 病例与跨区整合"),
]

CORE_COUNT_KEYS = ["mcq", "a1", "x", "判断题", "blank", "short", "term"]


def load_questions(path: Path):
    text = path.read_text(encoding="utf-8-sig")
    if path.suffix.lower() == ".js":
        text = text[text.index("{"):text.rindex("}") + 1]
    payload = json.loads(text)
    if isinstance(payload, list):
        return payload
    if isinstance(payload, dict):
        if isinstance(payload.get("questions"), list):
            return payload["questions"]
        if isinstance(payload.get("anatomy"), dict) and isinstance(payload["anatomy"].get("questions"), list):
            return payload["anatomy"]["questions"]
    raise ValueError("Expected a question list, or an object with a 'questions' array")


def normalize_questions(raw_questions):
    by_chapter = defaultdict(list)
    for raw in raw_questions:
        q = dict(raw)
        ch = int(q["chapter"])
        if ch not in {spec[0] for spec in CHAPTER_SPECS}:
            raise ValueError(f"Unknown chapter {ch}")
        q["chapter"] = ch
        q.setdefault("type", "mcq")
        by_chapter[ch].append(q)

    questions = []
    for ch in sorted(by_chapter):
        for num, q in enumerate(by_chapter[ch], 1):
            q["num"] = int(q.get("num") or num)
            q.setdefault("id", f"ana-rebuild-ch{ch:02d}-{q['num']:03d}")
            questions.append(q)
    questions.sort(key=lambda q: (q["chapter"], q["num"], q["id"]))
    return questions


def count_questions(qs):
    c = Counter()
    for q in qs:
        c[q["type"]] += 1
        sub = q.get("subType")
        if sub:
            key = str(sub).lower()
            if key in CORE_COUNT_KEYS:
                c[key] += 1
    counts = {k: c.get(k, 0) for k in CORE_COUNT_KEYS}
    for key in sorted(c):
        if key not in counts:
            counts[key] = c[key]
    counts["total"] = len(qs)
    return counts


def main():
    raw_questions = load_questions(Path(sys.argv[1])) if len(sys.argv) > 1 else []
    questions = normalize_questions(raw_questions)

    by_ch = defaultdict(list)
    for q in questions:
        by_ch[q["chapter"]].append(q)

    chapters = []
    for num, title, title_en, part, part_title in CHAPTER_SPECS:
        chapters.append({
            "chapter": num,
            "title": title,
            "titleEn": title_en,
            "part": part,
            "partTitle": part_title,
            "counts": count_questions(by_ch.get(num, [])),
        })

    meta = {
        "title": "人体解剖学",
        "totalChapters": len(chapters),
        "totalQuestions": len(questions),
        "counts": count_questions(questions),
    }
    data = {"meta": meta, "chapters": chapters, "questions": questions}

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    shards_dir = DATA_DIR / "shards"
    shards_dir.mkdir(parents=True, exist_ok=True)
    for old in shards_dir.glob("ch*.json"):
        old.unlink()

    for ch in CHAPTER_SPECS:
        num = ch[0]
        payload = json.dumps(by_ch.get(num, []), ensure_ascii=False, separators=(",", ":"))
        (shards_dir / f"ch{num:02d}.json").write_text(payload, encoding="utf-8")

    js_text = f"window.{GLOBAL_KEY} = " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n"
    (DATA_DIR / "questions.js").write_text(js_text, encoding="utf-8")
    manifest = {"meta": meta, "chapters": chapters, "shardPattern": "data/shards/ch{num}.json"}
    (DATA_DIR / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )

    print(f"Built anatomy skeleton: {len(chapters)} chapters, {len(questions)} questions")
    print("META:", json.dumps(meta, ensure_ascii=False))


if __name__ == "__main__":
    main()

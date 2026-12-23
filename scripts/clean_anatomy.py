#!/usr/bin/env python3
"""Apply curriculum exclusions and verified answer corrections to the bilingual anatomy bank.

Run after scripts/build_shards.py produced anatomy/data/questions.js, then run
scripts/build_shards.py again to refresh manifest.json and the chapter shards.

- Removes 58 head & neck questions outside the 2026 autumn syllabus (see
  HEAD_NECK_EXCLUDE in scripts/parse_anatomy.py).
- Applies CONTENT_FIXES below (verified answer / option / reference-answer
  corrections) to both the Chinese and English text where applicable.
- Recomputes per-chapter question numbers and all counts in meta/chapters.
"""

import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from parse_anatomy import HEAD_NECK_EXCLUDE  # noqa: E402

BUNDLE = ROOT / "anatomy" / "data" / "questions.js"

# field -> value updates applied to the specified question id
CONTENT_FIXES = {
    # A. Clear answer-letter corrections
    "ana-c323b30be7-0": {"answer": "C"},  # quadriceps femoris flexes hip + extends knee
    "ana-5b919ae2f8-0": {"answer": "B"},  # sciatic nerve: below piriformis
    "ana-09e043f3ec-0": {"answer": "A"},  # cut superficial to flexor retinaculum spares median n.
    "ana-b1116b5035-0": {"answer": "D"},  # midpalmar space -> Parona space
    "ana-a9a9bcbfbf-0": {"answer": "C"},  # medial border of triangle of auscultation = trapezius
    "ana-0981f6605e-0": {  # align Chinese option order with English, then B is correct in both
        "options": {"A": "腹股沟韧带", "B": "第7至第10肋软骨和剑突"},
        "answer": "B",
    },
    "ana-6028f84dac-0": {"answer": "ABC"},  # hepatic pedicle includes hepatic ducts

    # B. Repair option text so the keyed option is anatomically correct
    "ana-c604f3c588-0": {
        "options": {"B": "腹外斜肌（精索外筋膜）、腹内斜肌（提睾筋膜和肌）以及腹横筋膜（精索内筋膜）。"},
        "optionsEn": {"B": "external oblique (external spermatic fascia), internal oblique (cremasteric fascia and muscle), and transversalis fascia (internal spermatic fascia)."},
    },
    "ana-4b5ebe1455-0": {
        "options": {"A": "右腰升静脉"},
        "optionsEn": {"A": "right ascending lumbar vein"},
    },
    "ana-251d770f29-0": {
        "options": {"A": "肺门（肺根）"},
        "optionsEn": {"A": "at the hilum (root) of the lung"},
    },
    "ana-d60e5cb891-0": {
        "options": {"B": "乳头平面"},
        "optionsEn": {"B": "nipple line"},
    },
    "ana-152616313e-0": {
        "options": {"C": "剑突平面"},
        "optionsEn": {"C": "xiphoid process"},
    },
    "ana-2283128f9a-0": {
        "options": {"D": "腋中线第4肋处；斜裂沿从T3椎棘突至第6肋软骨的连线走行。"},
        "optionsEn": {"D": "4th rib in the midaxillary line, and the oblique fissure follows a line from the spine of T3 to the 6th costal cartilage."},
    },

    # C. Confirmed ambiguities
    "ana-4fdf149817-0": {
        "options": {"A": "肝肾隐窝（Morison隐窝）"},
        "optionsEn": {"A": "the hepatorenal recess (of Morison)"},
        "explanation": "仰卧位时腹膜腔最低处为肝肾隐窝（Morison隐窝），腹腔积液常先积聚于此；立位或坐位时液体沿结肠旁沟下流，女性最低处为直肠子宫陷凹（Douglas陷凹），可经阴道后穹窿穿刺引流。男性相应结构为直肠膀胱陷凹。",
        "explanationEn": "In the supine position the most dependent part of the peritoneal cavity is the hepatorenal recess (Morison's pouch), where fluid first collects; in the upright or sitting position fluid runs down the paracolic gutters and the lowest point in the female is the rectouterine pouch (of Douglas), accessible through the posterior vaginal fornix. The male equivalent is the rectovesical pouch.",
    },
    "ana-47316eb217-0": {"answer": "ACD"},  # opposition: abductor pollicis brevis + opponens muscles
    "ana-daf9092234-0": {"answer": "ABCDE"},  # richer blood supply also distinguishes small intestine

    # D. Reference-answer text corrections (subjective)
    "ana-2e8f6d30a2-0": {
        "answer": "奇静脉起自右腰升静脉，沿脊柱右前方上行，在第 4 胸椎水平绕右肺根向前，汇入上腔静脉。其属支有右侧肋间后静脉、半奇静脉、副半奇静脉、食管静脉及支气管静脉。左、右头臂静脉各由同侧颈内静脉与锁骨下静脉汇合而成，两侧头臂静脉汇成上腔静脉。",
        "answerEn": "The azygos vein originates from the right ascending lumbar vein, ascends along the anterior right side of the vertebral column, and at the level of the 4th thoracic vertebra curves anteriorly around the root of the right lung to enter the superior vena cava. It receives the right posterior intercostal veins, the hemiazygos and accessory hemiazygos veins, the esophageal veins, and the bronchial veins. The left and right brachiocephalic veins are formed by the confluence of the ipsilateral internal jugular vein and subclavian vein, and these two veins then converge to form the superior vena cava.",
    },
    "ana-98d759e88f-0": {
        "answerEn": "The external iliac artery extends from the anterior aspect of the sacroiliac joint to the deep surface of the inguinal ligament, continuing as the femoral artery. The external iliac vein accompanies it and is continuous with the femoral vein; the great saphenous vein drains into the femoral vein. The internal iliac artery enters the pelvic cavity anterior to the sacroiliac joint and divides into anterior and posterior trunks. The internal iliac vein accompanies the artery posteromedially.",
    },
}


def main():
    text = BUNDLE.read_text(encoding="utf-8")
    data = json.loads(text[text.index("{"):text.rindex("}") + 1])
    original_ids = {q["id"] for q in data["questions"]}
    assert HEAD_NECK_EXCLUDE <= original_ids, "missing head/neck ids"
    assert set(CONTENT_FIXES) <= original_ids, "missing fix ids"

    questions = []
    for q in data["questions"]:
        if q["id"] in HEAD_NECK_EXCLUDE:
            continue
        for field, value in CONTENT_FIXES.get(q["id"], {}).items():
            if isinstance(value, dict) and isinstance(q.get(field), dict):
                q[field].update(value)
            else:
                q[field] = value
        questions.append(q)

    # Recompute per-chapter numbering and counts
    seq = Counter()
    by_ch = defaultdict(Counter)
    for q in questions:
        seq[q["chapter"]] += 1
        q["num"] = seq[q["chapter"]]
        cnt = by_ch[q["chapter"]]
        cnt[q["type"]] += 1
        cnt[q["subType"].lower() if q["subType"] == "X" else q["subType"]] += 1
        cnt["total"] += 1

    for ch in data["chapters"]:
        cnt = by_ch[ch["chapter"]]
        ch["counts"] = {
            "mcq": cnt["mcq"],
            "a1": cnt["A1"],
            "x": cnt["x"],
            "judge": cnt["判断题"],
            "blank": cnt["blank"],
            "short": cnt["short"],
            "total": cnt["total"],
        }

    totals = Counter()
    for ch in data["chapters"]:
        totals.update(ch["counts"])
    data["questions"] = questions
    data["meta"]["totalQuestions"] = len(questions)
    data["meta"]["counts"] = {
        "mcq": totals["mcq"],
        "a1": totals["a1"],
        "x": totals["x"],
        "judge": totals["judge"],
        "blank": totals["blank"],
        "short": totals["short"],
        "total": len(questions),
    }

    BUNDLE.write_text(
        "window.ANATOMY_DATA = " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n",
        encoding="utf-8",
    )
    print(f"Removed {len(HEAD_NECK_EXCLUDE)} head/neck questions, applied {len(CONTENT_FIXES)} fixes; {len(questions)} questions remain")
    print("Counts:", json.dumps(data["meta"]["counts"], ensure_ascii=False))


if __name__ == "__main__":
    main()

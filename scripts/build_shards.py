#!/usr/bin/env python3
"""Split each course's data/questions.js into a tiny manifest.json and per-chapter shards.

Keeps data/questions.js intact so offline file:// mode still works unchanged.
"""

import gzip
import json
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
COURSES = [
    ("biochem", ROOT / "data/questions.js", ROOT / "data"),
    ("histology", ROOT / "histology/data/questions.js", ROOT / "histology/data"),
    ("immunology", ROOT / "immunology/data/questions.js", ROOT / "immunology/data"),
    ("mayuan", ROOT / "mayuan/data/questions.js", ROOT / "mayuan/data"),
    ("anatomy", ROOT / "anatomy/data/questions.js", ROOT / "anatomy/data"),
]


def load_js_bundle(path: Path):
    text = path.read_text(encoding="utf-8")
    start = text.index("{")
    end = text.rindex("}") + 1
    return json.loads(text[start:end])


def main():
    for name, src, out_dir in COURSES:
        data = load_js_bundle(src)
        shards_dir = out_dir / "shards"
        shards_dir.mkdir(parents=True, exist_ok=True)
        # Clean stale shards
        for old in shards_dir.glob("ch*.json"):
            old.unlink()

        by_ch = defaultdict(list)
        for q in data["questions"]:
            by_ch[int(q["chapter"])].append(q)

        chapter_sizes = []
        for ch in data["chapters"]:
            num = int(ch["chapter"])
            qs = by_ch.get(num, [])
            if "subtopics" not in ch or not isinstance(ch["subtopics"], list):
                seen = []
                for q in qs:
                    st = q.get("subtopic")
                    if isinstance(st, str) and st.strip() and st not in seen:
                        seen.append(st)
                if seen:
                    ch["subtopics"] = seen
            payload = json.dumps(qs, ensure_ascii=False, separators=(",", ":"))
            shard_path = shards_dir / f"ch{num:02d}.json"
            shard_path.write_text(payload, encoding="utf-8")
            chapter_sizes.append(len(payload.encode("utf-8")))

        manifest = {
            "meta": data["meta"],
            "chapters": data["chapters"],
            "shardPattern": "data/shards/ch{num}.json",
        }
        manifest_text = json.dumps(manifest, ensure_ascii=False, separators=(",", ":"))
        manifest_path = out_dir / "manifest.json"
        manifest_path.write_text(manifest_text, encoding="utf-8")

        full_raw = src.stat().st_size
        full_gz = len(gzip.compress(src.read_bytes()))
        man_raw = len(manifest_text.encode("utf-8"))
        man_gz = len(gzip.compress(manifest_text.encode("utf-8")))
        ch1_raw = chapter_sizes[0] if chapter_sizes else 0
        ch1_gz = len(gzip.compress((shards_dir / f"ch{int(data['chapters'][0]['chapter']):02d}.json").read_bytes()))
        max_raw = max(chapter_sizes) if chapter_sizes else 0

        print(
            f"[{name}] full={full_raw:,}B (gz {full_gz:,}B) | "
            f"manifest={man_raw:,}B (gz {man_gz:,}B) + ch1={ch1_raw:,}B (gz {ch1_gz:,}B) = "
            f"{man_raw + ch1_raw:,}B (gz {man_gz + ch1_gz:,}B) "
            f"({(1 - (man_gz + ch1_gz) / full_gz) * 100:.1f}% smaller first load!) | "
            f"max shard={max_raw:,}B"
        )


if __name__ == "__main__":
    main()

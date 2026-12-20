#!/usr/bin/env python3
import glob
import json
import math
import os

BASE_DIR = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
CH_DIR = os.path.join(BASE_DIR, "data", "chapters")
IN_DIR = os.path.join(BASE_DIR, "data", "i18n_in")
OUT_DIR = os.path.join(BASE_DIR, "data", "i18n_out")
os.makedirs(IN_DIR, exist_ok=True)
os.makedirs(OUT_DIR, exist_ok=True)

MAX_PER_SHARD = 55

def main():
    files = sorted(glob.glob(os.path.join(CH_DIR, "ch*.json")))
    if len(files) != 27:
        raise SystemExit(f"Expected 27 chapter files, got {len(files)}")

    manifest = []
    total_q = 0
    for fpath in files:
        with open(fpath, "r", encoding="utf-8") as f:
            ch_data = json.load(f)
        ch = ch_data["chapter"]
        title = ch_data["title"]
        qs = ch_data["questions"]
        total_q += len(qs)

        compact = []
        for q in qs:
            item = {
                "id": q["id"],
                "type": q["type"],
                "subType": q["subType"],
                "stem": q["stem"],
            }
            if q["type"] == "mcq":
                item["options"] = q["options"]
            else:
                item["answer"] = q["answer"]
            compact.append(item)

        n_parts = max(1, math.ceil(len(compact) / MAX_PER_SHARD))
        chunk_size = math.ceil(len(compact) / n_parts)
        for p in range(n_parts):
            chunk = compact[p * chunk_size : (p + 1) * chunk_size]
            if not chunk:
                continue
            sid = f"ch{ch:02d}_p{p + 1}"
            in_path = os.path.join(IN_DIR, f"{sid}.json")
            out_path = os.path.join(OUT_DIR, f"{sid}.json")
            with open(in_path, "w", encoding="utf-8") as out_f:
                json.dump(chunk, out_f, ensure_ascii=False, separators=(",", ":"))
            has_html_table = any("<table" in json.dumps(x, ensure_ascii=False) for x in chunk)
            has_frac = any("frac" in json.dumps(x, ensure_ascii=False) for x in chunk)
            manifest.append({
                "shardId": sid,
                "chapter": ch,
                "title": title,
                "count": len(chunk),
                "ids": [x["id"] for x in chunk],
                "inPath": in_path,
                "outPath": out_path,
                "hasTable": has_html_table,
                "hasFrac": has_frac,
            })

    manifest_path = os.path.join(IN_DIR, "manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)

    print(f"Prepared {len(manifest)} shards covering {total_q} questions -> {manifest_path}")

if __name__ == "__main__":
    main()

#!/usr/bin/env python3
import os
import json
import math

BASE_DIR = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
DRAFT_DIR = os.path.join(BASE_DIR, "data", "draft")
SHARD_IN = os.path.join(BASE_DIR, "data", "shard_in")
SHARD_OUT = os.path.join(BASE_DIR, "data", "shard_out")
os.makedirs(SHARD_IN, exist_ok=True)
os.makedirs(SHARD_OUT, exist_ok=True)

MAX_PER_SHARD = 55

manifest = []
for ch in range(1, 28):
    with open(os.path.join(DRAFT_DIR, f"ch{ch:02d}.json"), "r", encoding="utf-8") as f:
        data = json.load(f)
    qs = data["questions"]
    n_shards = max(1, math.ceil(len(qs) / MAX_PER_SHARD))
    chunk_size = math.ceil(len(qs) / n_shards)
    for k in range(n_shards):
        chunk = qs[k * chunk_size : (k + 1) * chunk_size]
        if not chunk:
            continue
        shard_id = f"ch{ch:02d}_p{k+1}"
        in_path = os.path.join(SHARD_IN, f"{shard_id}.json")
        out_path = os.path.join(SHARD_OUT, f"{shard_id}.json")
        shard_obj = {
            "shardId": shard_id,
            "chapter": ch,
            "part": data["part"],
            "partTitle": data["partTitle"],
            "title": data["title"],
            "totalParts": n_shards,
            "partIndex": k + 1,
            "count": len(chunk),
            "questions": chunk,
        }
        with open(in_path, "w", encoding="utf-8") as f:
            json.dump(shard_obj, f, ensure_ascii=False, indent=2)
        miss = [q["num"] for q in chunk if q["type"] == "mcq" and not q.get("answer")]
        bad_opt = [q["num"] for q in chunk if q["type"] == "mcq" and len(q.get("options", {})) < 5]
        manifest.append({
            "shardId": shard_id,
            "chapter": ch,
            "title": data["title"],
            "count": len(chunk),
            "inPath": in_path,
            "outPath": out_path,
            "missingAns": miss,
            "badOpt": bad_opt,
        })

with open(os.path.join(SHARD_IN, "manifest.json"), "w", encoding="utf-8") as f:
    json.dump(manifest, f, ensure_ascii=False, indent=2)

print(f"Created {len(manifest)} shards across 27 chapters (max {MAX_PER_SHARD} Qs/shard).")
for m in manifest:
    extra = ""
    if m["missingAns"]: extra += f" miss={m['missingAns']}"
    if m["badOpt"]: extra += f" badOpt={m['badOpt']}"
    print(f"  {m['shardId']:>9}: {m['count']:2d} Qs | {m['title']}{extra}")

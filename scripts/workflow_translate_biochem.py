import json
import os

BASE_DIR = os.environ.get("BIOCHEM_QUIZ_DIR", os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MANIFEST_PATH = os.path.join(BASE_DIR, "data", "i18n_in", "manifest.json")

with open(MANIFEST_PATH, "r", encoding="utf-8") as f:
    manifest = json.load(f)

def is_valid_shard(m):
    op = m["outPath"]
    if not os.path.exists(op) or os.path.getsize(op) < 20:
        return False
    try:
        src = json.load(open(m["inPath"], "r", encoding="utf-8"))
        out = json.load(open(op, "r", encoding="utf-8"))
        if not isinstance(out, dict):
            return False
        for item in src:
            qid = item["id"]
            if qid not in out or not isinstance(out[qid], dict):
                return False
            tr = out[qid]
            if not isinstance(tr.get("stemEn"), str) or not tr["stemEn"].strip():
                return False
            if item["type"] == "mcq":
                oe = tr.get("optionsEn")
                if not isinstance(oe, dict) or set(oe.keys()) != set(item["options"].keys()):
                    return False
                if any(not isinstance(v, str) or not v.strip() for v in oe.values()):
                    return False
            else:
                if not isinstance(tr.get("answerEn"), str) or not tr["answerEn"].strip():
                    return False
        return True
    except Exception:
        return False

pending = [m for m in manifest if not is_valid_shard(m)]
log(f"Total i18n shards: {len(manifest)}, pending: {len(pending)}")

def build_prompt(m):
    sid = m["shardId"]
    notes = []
    if m.get("hasFrac"):
        notes.append("- Preserve exact HTML math fractions (`<span class=\"math\">`, `<span class=\"frac\">`, `<span class=\"num\">`, `<span class=\"den\">`, `<i>`, `<sub>`, `<sup>`) verbatim for formulas like the Michaelis-Menten equation (`ch02-a1-021`).")
    if m.get("hasTable"):
        notes.append("- Preserve all HTML table tags (`<table><thead><tbody><tr><th><td><br><strong>`) and translate table titles, headers, and cell text cleanly into English (keep option letters A–E and numeric values exact).")
    extra = ("\n" + "\n".join(notes)) if notes else ""

    return f"""Translate Biochemistry & Molecular Biology exercise shard `{sid}` ({m['title']}, {m['count']} questions) from Chinese to accurate academic English.

Input JSON array: `{m['inPath']}`
Output JSON object: `{m['outPath']}`

Required output format (a single JSON object keyed by exact question `id`):
- For `type == "mcq"`:
  `"<id>": {{"stemEn": "...", "optionsEn": {{"A": "...", "B": "...", ...}}}}`
  (Keep the exact same option keys as `options` in the input — e.g. A–E, A–D, or A–H.)
- For `type == "term"` or `type == "short"`:
  `"<id>": {{"stemEn": "...", "answerEn": "..."}}`

Translation rules:
1. Use standard medical/biochemistry English terminology (Lehninger / Harper style), concise, natural, and faithful to the Chinese question and answer.
2. Preserve all inline HTML tags properly (`<sub>`, `<sup>`, `<i>`, `<b>`, `<strong>`, `<em>`, `<br>`, `<ul>`, `<ol>`, `<li>`, `<table>`, `<thead>`, `<tbody>`, `<tr>`, `<th>`, `<td>`, `<span class="math">`, `<span class="frac">`, `<span class="num">`, `<span class="den">`). Do NOT introduce unescaped `<` or `>` as text (use `&lt;` / `&gt;` if comparison symbols appear).
3. Keep numbers, units, chemical formulas, gene/protein symbols, and Greek letters (α, β, γ, δ, ε, Δ, μ) accurate.
4. For `term` questions where the Chinese stem already contains the English term in parentheses (e.g. `等电点(pI)`), output the clean English term (e.g. `isoelectric point (pI)`).{extra}
5. Read `{m['inPath']}`, write the complete JSON object directly to `{m['outPath']}` via `write_file` in one call, run one short `python3` validation script checking every `id`, non-empty `stemEn`, exact `optionsEn` key match & non-empty values for MCQs, and non-empty `answerEn` for term/short, then immediately call `finish` with `{{"shardId": "{sid}", "count": {m['count']}, "status": "ok"}}`.
"""

SCHEMA = {
    "type": "object",
    "properties": {
        "shardId": {"type": "string"},
        "count": {"type": "integer"},
        "status": {"type": "string"},
    },
    "required": ["shardId", "count", "status"],
}

BATCH_SIZE = 8
done = []
for i in range(0, len(pending), BATCH_SIZE):
    batch = pending[i : i + BATCH_SIZE]
    bno = i // BATCH_SIZE + 1
    tb = (len(pending) + BATCH_SIZE - 1) // BATCH_SIZE
    phase(f"Batch {bno}/{tb} ({batch[0]['shardId']}..{batch[-1]['shardId']})")
    res = await parallel(
        batch,
        lambda m: agent(
            build_prompt(m),
            schema=SCHEMA,
            role=f"Translate {m['shardId']}",
            model="flash",
        ),
    )
    for r in res:
        log(f"  DONE {r['shardId']}: {r['count']} Qs | {r['status']}")
        done.append(r)

log(f"All {len(done)} pending i18n shards completed!")
print(json.dumps({"completed": len(done), "total": len(manifest)}, ensure_ascii=False))

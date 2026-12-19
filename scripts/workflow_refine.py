import json
import os

BASE_DIR = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
MANIFEST_PATH = os.path.join(BASE_DIR, "data", "shard_in", "manifest.json")
RAW_DIR = os.path.join(BASE_DIR, "data", "raw")

with open(MANIFEST_PATH, "r", encoding="utf-8") as f:
    manifest = json.load(f)

# Skip already-completed valid shards if re-running
pending = []
for m in manifest:
    op = m["outPath"]
    if os.path.exists(op) and os.path.getsize(op) > 200:
        try:
            d = json.load(open(op, "r", encoding="utf-8"))
            if len(d.get("questions", [])) == m["count"] and all(q.get("explanation", "").strip() for q in d["questions"]):
                continue
        except Exception:
            pass
    pending.append(m)

log(f"Total shards: {len(manifest)}, pending: {len(pending)}")

def build_prompt(m):
    ch = m["chapter"]
    sid = m["shardId"]
    extra_notes = []
    if m["missingAns"]:
        extra_notes.append(f"- Missing scan MCQ answers in this shard: {m['missingAns']}. Derive the exact correct option letter from ch{ch:02d}_notes.txt and standard 人卫版《生物化学与分子生物学》knowledge, set `\"answerRecovered\": true`, and append `（原书扫描页此处答案缺印，已依据教材知识点核定）` to `explanation`.")
    if m["badOpt"]:
        extra_notes.append(f"- MCQs with <5 options detected: {m['badOpt']}. Check `data/raw/ch{ch:02d}_q.txt` carefully to restore any missing/merged options (note: if the book genuinely only printed 4 options like Ch12 B1 Q43-50, keep those 4 options accurately). For Ch09 Q134, include Table 9-9 as clean HTML `<table>` inside `stem` and restore all 5 options A-E from `ch09_q.txt`.")
    if ch == 15:
        extra_notes.append('- For `ch15-short-009` (简答题 Q9), add `"images": ["assets/fig15_1.png"]` (do NOT drop it).')
    if ch == 17:
        extra_notes.append('- For `ch17-a2-073` (A2 Q73), add `"images": ["assets/fig17_2.png"]` (do NOT drop it).')
    if ch == 2:
        extra_notes.append('- For `ch02-a1-021` (米氏方程), preserve the clean HTML fraction `<span class="math">...</span>` options already in the draft (verified from page 38 image; correct answer is C).')
    if ch == 5:
        extra_notes.append('- For Ch05 B1 Q21-28, note that the book uses 7 options A-G (and check `ch05_q.txt` if option G was misprinted as `C.`).')

    extra_block = "\n".join(extra_notes) if extra_notes else "- No flagged missing answers or bad options in this shard, but still double-check OCR quality."

    return f"""Process biochemistry exercise shard `{sid}` ({m['title']}, {m['count']} questions).

Input file:
- Draft JSON to refine: `{m['inPath']}`
- Reference files (READ ONLY IF NEEDED for missing answers, bad options, or tables): `{RAW_DIR}/ch{ch:02d}_notes.txt`, `{RAW_DIR}/ch{ch:02d}_q.txt`, `{RAW_DIR}/ch{ch:02d}_a.txt`

Output file:
- Write refined JSON to: `{m['outPath']}`

Special attention for this shard:
{extra_block}

Rules (follow strictly, finish swiftly):
1. Preserve EVERY question (`{m['count']}` questions total) and keep exact `id`, `chapter`, `type`, `subType`, `num`, and (for B1) `groupId`, `groupPrompt` unchanged.
2. Clean OCR errors thoroughly in `stem`, `options`, and `answer`:
   - `IRNA`/`1RNA`/`LRNA` → `tRNA` (or `rRNA`/`mRNA` if context demands)
   - `V-连接` → `N-连接`, `0-连接` → `O-连接`, `8-氨基` → `ε-氨基`
   - `K.` → `K<sub>m</sub>`, `Vma`/`Vmu` → `V<sub>max</sub>`
   - `NAD4`/`NAD'` → `NAD<sup>+</sup>`, `Ca2` → `Ca<sup>2+</sup>`, `C。2` → `C<sub>α</sub>2`, `Zn24` → `Zn<sup>2+</sup>`
   - `肮蛋白` → `朊蛋白`, `个` → `↑` inside trend tables, Greek letters (`α-`, `β-`, `γ-`, `δ-`, `ε-`)
   - Convert Unicode subscripts/superscripts cleanly using `<sub>`/`<sup>` where helpful.
   - Remove leaked page headers/footers, bare page numbers, or erratic mid-word spaces in Chinese.
   - Format tabular data inside stems/answers (e.g. 表4-1, 表8-5~11, 表9-9~13, 表12-5~6, 表17-4, 表21-1) as clean HTML `<table><thead>...</thead><tbody>...</tbody></table>`.
3. Write a concise, textbook-accurate Chinese `explanation` for EVERY single question:
   - **MCQ (`type == "mcq"`)**: 2–3 sentences explaining the biochemical mechanism/concept supporting the correct option (for negative questions, explicitly state why the chosen option is wrong). `answer` must be a single uppercase letter key existing in `options`.
   - **名词解释 (`type == "term"`)**: Keep full reference definition in `answer`; write 1–2 concise sentences of 核心考点/记忆关键词/临床意义 in `explanation`.
   - **简答题 (`type == "short"`)**: Keep full reference answer in `answer`; write a concise 答题要点与逻辑框架 in `explanation`.
   - Allowed HTML tags only: `<sub>`, `<sup>`, `<br>`, `<strong>`, `<em>`, `<table>`, `<thead>`, `<tbody>`, `<tr>`, `<th>`, `<td>`, `<ul>`, `<ol>`, `<li>`, `<span class="math">`, `<span class="frac">`, `<span class="num">`, `<span class="den">`, `<i>`.
4. Read `{m['inPath']}` directly (skip raw files unless this shard has missing answers, bad options, or tables), write the complete refined JSON `{{"shardId": "{sid}", "chapter": {ch}, "questions": [...]}}` directly to `{m['outPath']}` via `write_file` in one call, run one short `python3` check verifying JSON validity, `len(questions) == {m['count']}`, valid MCQ single-letter answer keys, and `len(explanation) >= 12` for all items, then immediately call `finish`.
5. Return a brief one-line status string via `finish`.
"""

SCHEMA = {
    "type": "object",
    "properties": {
        "shardId": {"type": "string"},
        "count": {"type": "integer"},
        "recovered": {"type": "integer"},
        "status": {"type": "string"},
    },
    "required": ["shardId", "count", "status"],
}

BATCH_SIZE = 6
results = []
for i in range(0, len(pending), BATCH_SIZE):
    batch = pending[i : i + BATCH_SIZE]
    batch_no = i // BATCH_SIZE + 1
    total_batches = (len(pending) + BATCH_SIZE - 1) // BATCH_SIZE
    phase(f"Batch {batch_no}/{total_batches} ({batch[0]['shardId']}..{batch[-1]['shardId']})")
    res = await parallel(
        batch,
        lambda m: agent(
            build_prompt(m),
            schema=SCHEMA,
            role=f"Refine {m['shardId']}",
            model="flash",
        ),
    )
    for r in res:
        log(f"  DONE {r['shardId']}: {r['count']} Qs | {r['status']}")
        results.append(r)

log(f"All {len(results)} pending shards completed!")
print(json.dumps({"completed": len(results)}, ensure_ascii=False))

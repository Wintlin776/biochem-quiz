#!/usr/bin/env python3
import os
import re
import json
from collections import defaultdict

BASE_DIR = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
RAW_DIR = os.path.join(BASE_DIR, "data", "raw")
DRAFT_DIR = os.path.join(BASE_DIR, "data", "draft")
os.makedirs(DRAFT_DIR, exist_ok=True)

def load_meta():
    with open(os.path.join(RAW_DIR, "chapters_meta.json"), "r", encoding="utf-8") as f:
        return json.load(f)

def is_header_or_footer(line, ch_title):
    s = line.strip()
    if not s:
        return True
    if re.match(r"^---\s*PAGE\s+\d+\s*---$", s):
        return True
    # bare page number (1-3 digits)
    if re.match(r"^\d{1,3}$", s):
        return True
    ns = re.sub(r"\s+", "", s)
    # part headers
    if re.match(r"^第[一二三四]篇(生物分子结构与功能|代谢及其调节|分子生物学|医学专题)$", ns):
        return True
    # chapter headers (including occasional OCR typo like 第七章搪代谢)
    if re.match(r"^第[一二三四五六七八九十百]+章", ns) and len(ns) <= 22:
        # check similarity with title (avoid dropping a short question that mentions a chapter)
        if not re.match(r"^\d+\.", ns):
            return True
    if ns in ("习题", "参考答案"):
        return True
    return False

def clean_lines(text, ch_title):
    out = []
    for line in text.splitlines():
        if is_header_or_footer(line, ch_title):
            continue
        out.append(line.rstrip())
    return out

def split_sections(lines):
    """Split lines into ('term', 'mcq', 'short') dicts."""
    sec = None
    buckets = {"term": [], "mcq": [], "short": []}
    for line in lines:
        ns = re.sub(r"\s+", "", line)
        if re.match(r"^一、名词解释", ns):
            sec = "term"
            continue
        if re.match(r"^二、选择题", ns):
            sec = "mcq"
            continue
        if re.match(r"^三、简答题", ns):
            sec = "short"
            continue
        if sec:
            buckets[sec].append(line)
    return buckets

def parse_numbered_items(lines, max_expected_jump=10):
    """Parse numbered items like '1. foo', '2.bar', continuing multi-line items."""
    items = []
    cur_num = None
    cur_lines = []
    for line in lines:
        s = line.strip()
        if not s:
            continue
        # Match leading number followed by dot/pause-dot (avoid matching decimals like 3.14 or 1.2nm inside wrapped lines unless plausible)
        m = re.match(r"^(\d{1,3})\s*[.、．]\s*(.*)$", s)
        if m:
            n = int(m.group(1))
            rest = m.group(2).strip()
            # Ensure plausible sequence start or increment
            if cur_num is None and n == 1:
                cur_num = n
                cur_lines = [rest] if rest else []
                continue
            elif cur_num is not None and (cur_num < n <= cur_num + max_expected_jump):
                items.append((cur_num, "\n".join(cur_lines).strip()))
                cur_num = n
                cur_lines = [rest] if rest else []
                continue
            elif cur_num is None and 1 <= n <= 5:
                cur_num = n
                cur_lines = [rest] if rest else []
                continue
        if cur_num is not None:
            cur_lines.append(s)
    if cur_num is not None:
        items.append((cur_num, "\n".join(cur_lines).strip()))
    return items

def parse_options_from_lines(lines):
    """Extract A..E (occasionally F/G) options from lines, supporting multi-column layout."""
    # First split each line on 2+ spaces before an option marker like 'B.' or 'C.'
    chunks = []
    for line in lines:
        s = line.strip()
        if not s:
            continue
        # Parse options even if single line or missing dot only before B/C/D/E with 2+ spaces
        parts = re.split(r"(?:\s{2,}|\t+)(?=[A-G]\s*[.、．](?:\s|\S))", s)
        for p in parts:
            ps = p.strip()
            if ps:
                chunks.append(ps)
    opts = {}
    cur_k = None
    for ch in chunks:
        # Handle option label like "A. text", "B.text", "D. 4 个亚基"
        m = re.match(r"^([A-G])\s*[.、．]\s*(.*)$", ch)
        # Also handle edge case "B.S 形曲线" (where S belongs to value!)
        if m:
            k = m.group(1)
            v = m.group(2).strip()
            # Only treat as next option if expected order (A first, or <= 2 ahead, or not duplicating existing)
            expected = list("ABCDEFG")
            if k not in opts or (cur_k is None and k == "A"):
                cur_k = k
                opts[k] = v
                continue
        if cur_k is not None:
            # Handle line continuation
            joiner = "" if (re.search(r"[\u4e00-\u9fff]$", opts[cur_k]) and re.match(r"^[\u4e00-\u9fff]", ch)) else " "
            opts[cur_k] = (opts[cur_k] + joiner + ch).strip()
    return opts

def parse_mcq_section(ch_num, lines):
    """Parse A1, A2, B1 subsections."""
    sub = "A1"
    questions = []
    group_counter = 0
    cur_group_id = None
    cur_group_prompt = None
    cur_group_opts = None
    cur_group_range = None

    # Helper to flush a single collected question
    i = 0
    n = len(lines)
    while i < n:
        line = lines[i]
        s = line.strip()
        ns = re.sub(r"\s+", "", s)

        if not s:
            i += 1
            continue

        # Detect subsection header
        m_sub = re.match(r"^[【\[]\s*([AB]\d?)\s*型?\s*题\s*[】\]]$", ns)
        if m_sub:
            raw_sub = m_sub.group(1)
            sub = "B1" if raw_sub in ("B", "B1") else raw_sub
            i += 1
            continue

        # Detect B1 shared-options header e.g. (70~71题共用备选答案)
        m_grp = re.match(r"^[（(]\s*(\d+)\s*[~～—–\-－]\s*(\d+)\s*题\s*共用\s*备选\s*答案\s*[）)]$", ns)
        if m_grp:
            sub = "B1"
            group_counter += 1
            g_start, g_end = int(m_grp.group(1)), int(m_grp.group(2))
            cur_group_id = f"ch{ch_num:02d}-b1-g{group_counter}"
            cur_group_prompt = f"（{g_start}～{g_end}题共用备选答案）"
            cur_group_range = (g_start, g_end)
            # Read option lines until the first numbered question
            i += 1
            opt_lines = []
            while i < n:
                sl = lines[i].strip()
                nsl = re.sub(r"\s+", "", sl)
                if re.match(r"^\d{1,3}\s*[.、．]", sl) or re.match(r"^[（(]\s*\d+", nsl) or re.match(r"^[【\[]", nsl):
                    break
                if sl:
                    opt_lines.append(lines[i])
                i += 1
            cur_group_opts = parse_options_from_lines(opt_lines)
            continue

        # Detect numbered question start (only ignore literal decimal measurements like 36.5mmol/L)
        m_q = re.match(r"^(\d{1,3})\s*[.、．]\s*(.*)$", s)
        if m_q and re.match(r"^36\.5\s*mmol", s, re.I):
            m_q = None
        if m_q:
            q_num = int(m_q.group(1))
            first_text = m_q.group(2).strip()
            # Determine if this is B1 child or regular A1/A2
            if sub == "B1" and cur_group_id:
                stem_lines = [first_text] if first_text else []
                i += 1
                while i < n:
                    sl = lines[i].strip()
                    nsl = re.sub(r"\s+", "", sl)
                    if not sl:
                        i += 1
                        continue
                    if (re.match(r"^\d{1,3}\s*[.、．]", sl)
                        or re.match(r"^[（(]\s*\d+\s*[~～—–\-－]\s*\d+\s*题", nsl)
                        or re.match(r"^[【\[]\s*[AB]\d?\s*型?\s*题\s*[】\]]$", nsl)):
                        break
                    # Some B1 questions might have rare trailing options? No, keep as stem
                    stem_lines.append(sl)
                    i += 1
                stem = join_cn_lines(stem_lines)
                questions.append({
                    "id": f"ch{ch_num:02d}-b1-{q_num:03d}",
                    "chapter": ch_num,
                    "type": "mcq",
                    "subType": "B1",
                    "num": q_num,
                    "groupId": cur_group_id,
                    "groupPrompt": cur_group_prompt,
                    "stem": stem,
                    "options": dict(cur_group_opts or {}),
                    "answer": "",
                    "answerRecovered": False,
                    "explanation": "",
                })
                continue
            else:
                # A1 or A2: collect stem until first line starting with A. / A、
                stem_lines = [first_text] if first_text else []
                opt_lines = []
                in_opts = False
                i += 1
                while i < n:
                    sl = lines[i].strip()
                    nsl = re.sub(r"\s+", "", sl)
                    if not sl:
                        i += 1
                        continue
                    # Stop if next question, subsection header, or B1 group header
                    if (re.match(r"^[【\[]\s*[AB]\d?\s*型?\s*题\s*[】\]]$", nsl)
                        or re.match(r"^[（(]\s*\d+\s*[~～—–\-－]\s*\d+\s*题", nsl)):
                        break
                    if in_opts and re.match(r"^\d{1,3}\s*[.、．]\s*", sl) and not re.match(r"^36\.5\s*mmol", sl, re.I):
                        next_num = int(re.match(r"^(\d{1,3})", sl).group(1))
                        # Avoid splitting on e.g. "0.5" or "2.3" inside options
                        if next_num > q_num or (q_num == next_num):
                            break
                        # Handle OCR misprinted jumps like Q149->Q159
                        if next_num >= q_num - 2 and re.match(r"^\d{1,3}\s*[.、．]\s*[\u4e00-\u9fffA-Za-z]", sl):
                            break
                    if not in_opts and re.match(r"^A\s*[.、．](?:\s|\S)", sl):
                        in_opts = True
                        opt_lines.append(lines[i])
                    elif in_opts:
                        opt_lines.append(lines[i])
                    else:
                        # Sometimes A1 question wraps straight into A. without newline? unlikely, check next
                        # Check if a single question has no options yet and next numbered Q starts
                        if not opt_lines and re.match(r"^\d{1,3}\s*[.、．]\s*[\u4e00-\u9fff]", sl):
                            next_num = int(re.match(r"^(\d{1,3})", sl).group(1))
                            if next_num == q_num + 1:
                                break
                        stem_lines.append(sl)
                    i += 1
                stem = join_cn_lines(stem_lines)
                opts = parse_options_from_lines(opt_lines)
                questions.append({
                    "id": f"ch{ch_num:02d}-{sub.lower()}-{q_num:03d}",
                    "chapter": ch_num,
                    "type": "mcq",
                    "subType": sub,
                    "num": q_num,
                    "stem": stem,
                    "options": opts,
                    "answer": "",
                    "answerRecovered": False,
                    "explanation": "",
                })
                continue
        i += 1
    return questions

def join_cn_lines(lines):
    if not lines:
        return ""
    res = lines[0].strip()
    for ln in lines[1:]:
        ln = ln.strip()
        if not ln:
            continue
        if re.search(r"[\u4e00-\u9fff，。；：、（）！？]$", res) and re.match(r"^[\u4e00-\u9fff（(]", ln):
            res += ln
        else:
            res += " " + ln
    return res

def parse_mcq_answers(lines):
    """Parse letter answer keys like '1.C 2.D 30 C S0.D S1.A'."""
    answers = {}
    full = "\n".join(lines)
    # Fix common OCR 'S0.' -> '80.', 'S1.' -> '81.', 'O' -> '0' in number prefixes
    # First find tokens with digits/S + optional dot + A-G
    # Split on whitespace/commas
    tokens = re.findall(r"(?<![A-Za-z0-9])([S\d]{1,3})\s*[.、．]?\s*([A-G])(?![A-Za-z0-9])", full)
    for num_str, ans in tokens:
        # ignore subsection tags like A1, A2, B1 (regex wouldn't match those anyway)
        if num_str.startswith("S") and len(num_str) == 2 and num_str[1].isdigit():
            n = int("8" + num_str[1])
        elif num_str.isdigit():
            n = int(num_str)
        else:
            continue
        if 1 <= n <= 250 and n not in answers:
            answers[n] = ans
    return answers

def main():
    meta = load_meta()
    total_term = total_a1 = total_a2 = total_b1 = total_short = 0
    total_missing_ans = 0
    total_bad_opts = 0
    summary = []

    print(f"{'Ch':>3} | {'Term':>4} {'A1':>4} {'A2':>4} {'B1':>4} {'Short':>5} {'Tot':>5} | {'MissAns':>7} {'BadOpt':>6} | Gaps")
    print("-" * 85)

    for m in meta:
        ch = m["chapter"]
        title = m["title"]
        with open(os.path.join(RAW_DIR, f"ch{ch:02d}_q.txt"), "r", encoding="utf-8") as f:
            q_text = f.read()
        with open(os.path.join(RAW_DIR, f"ch{ch:02d}_a.txt"), "r", encoding="utf-8") as f:
            a_text = f.read()

        q_secs = split_sections(clean_lines(q_text, title))
        a_secs = split_sections(clean_lines(a_text, title))

        # Parse terms
        term_qs = parse_numbered_items(q_secs["term"])
        term_as = dict(parse_numbered_items(a_secs["term"]))
        # Handle edge case: Ch06 has a single unnumbered term "维生素(vitamin)"
        if ch == 6 and not term_qs and q_secs["term"]:
            first_term = " ".join(l.strip() for l in q_secs["term"] if l.strip())
            term_qs = [(1, first_term)]
            if 1 not in term_as and a_secs["term"]:
                term_as = {1: "\n".join(l.strip() for l in a_secs["term"] if l.strip())}

        # Parse MCQs
        # Pre-normalize known single-char OCR glitches in MCQ question text
        mcq_lines = list(q_secs["mcq"])
        if ch == 2:
            # Q21 formula options are images in PDF; inject clean HTML fraction placeholders so Q22 splits cleanly
            new_ml = []
            for ln in mcq_lines:
                if re.match(r"^\s*D\s+E\s*$", ln):
                    continue
                if re.search(r"21\.\s*米氏", ln):
                    new_ml.append(ln)
                    new_ml.append('A. <span class="math"><i>v</i> = <span class="frac"><span class="num"><i>K</i><sub>m</sub> + [S]</span><span class="den"><i>V</i><sub>max</sub> + [S]</span></span></span>    B. <span class="math"><i>v</i> = <span class="frac"><span class="num"><i>V</i><sub>max</sub> + [S]</span><span class="den"><i>K</i><sub>m</sub> + [S]</span></span></span>    C. <span class="math"><i>v</i> = <span class="frac"><span class="num"><i>V</i><sub>max</sub>[S]</span><span class="den"><i>K</i><sub>m</sub> + [S]</span></span></span>')
                    new_ml.append('D. <span class="math"><i>v</i> = <span class="frac"><span class="num"><i>K</i><sub>m</sub> + [S]</span><span class="den"><i>V</i><sub>max</sub>[S]</span></span></span>    E. <span class="math"><i>v</i> = <span class="frac"><span class="num"><i>K</i><sub>m</sub>[S]</span><span class="den"><i>V</i><sub>max</sub> + [S]</span></span></span>')
                    continue
                new_ml.append(ln)
            mcq_lines = new_ml
        elif ch == 3:
            mcq_lines = [re.sub(r"\bB\s{2,}二叶草结构", "B. 三叶草结构", ln) for ln in mcq_lines]
        elif ch == 8:
            mcq_lines = [re.sub(r"^(\s*)51已知", r"\g<1>51. 已知", ln) for ln in mcq_lines]
        elif ch == 9:
            mcq_lines = [re.sub(r"^(\s*)159\.\s*糖彻底氧化供能", r"\g<1>149. 糖彻底氧化供能", ln) for ln in mcq_lines]
        elif ch == 27:
            mcq_lines = [re.sub(r"^(\s*)36\.5mmol/L", r"\g<1> 36.5mmol/L", ln) for ln in mcq_lines]
        mcq_qs = parse_mcq_section(ch, mcq_lines)
        mcq_as = parse_mcq_answers(a_secs["mcq"])

        # Parse Short answers
        short_qs = parse_numbered_items(q_secs["short"])
        short_as = dict(parse_numbered_items(a_secs["short"]))

        # Assemble
        questions = []
        gaps = []

        # Terms
        term_nums = [n for n, _ in term_qs]
        if term_nums != list(range(1, len(term_nums) + 1)):
            gaps.append(f"term:{term_nums}")
        for n, stem in term_qs:
            ans = term_as.get(n, "")
            questions.append({
                "id": f"ch{ch:02d}-term-{n:03d}",
                "chapter": ch,
                "type": "term",
                "subType": "名词解释",
                "num": n,
                "stem": re.sub(r"\s*\n\s*", " ", stem).strip(),
                "answer": ans,
                "explanation": "",
            })

        # MCQs
        mcq_nums = [q["num"] for q in mcq_qs]
        expected_mcq = list(range(1, len(mcq_nums) + 1))
        if mcq_nums != expected_mcq:
            missing_nums = sorted(set(range(1, max(mcq_nums, default=0) + 1)) - set(mcq_nums))
            dups = [x for x in set(mcq_nums) if mcq_nums.count(x) > 1]
            gaps.append(f"mcq_miss:{missing_nums[:10]} dup:{dups[:5]}")
        miss_ans = []
        bad_opt = []
        a1_c = a2_c = b1_c = 0
        for q in mcq_qs:
            n = q["num"]
            if q["subType"] == "A1": a1_c += 1
            elif q["subType"] == "A2": a2_c += 1
            else: b1_c += 1
            ans = mcq_as.get(n, "")
            if ans:
                q["answer"] = ans
            else:
                miss_ans.append(n)
            if len(q["options"]) < 5:
                bad_opt.append(f"{n}({len(q['options'])})")
            questions.append(q)

        # Short
        short_nums = [n for n, _ in short_qs]
        if short_nums != list(range(1, len(short_nums) + 1)):
            gaps.append(f"short:{short_nums}")
        for n, stem in short_qs:
            ans = short_as.get(n, "")
            questions.append({
                "id": f"ch{ch:02d}-short-{n:03d}",
                "chapter": ch,
                "type": "short",
                "subType": "简答题",
                "num": n,
                "stem": re.sub(r"\s*\n\s*", " ", stem).strip(),
                "answer": ans,
                "explanation": "",
            })

        miss_term_ans = [n for n, _ in term_qs if not term_as.get(n)]
        miss_short_ans = [n for n, _ in short_qs if not short_as.get(n)]
        if miss_term_ans:
            gaps.append(f"t_noans:{miss_term_ans}")
        if miss_short_ans:
            gaps.append(f"s_noans:{miss_short_ans}")

        draft_obj = {
            "chapter": ch,
            "part": m["part"],
            "partTitle": m["partTitle"],
            "title": title,
            "stats": {
                "term": len(term_qs),
                "a1": a1_c,
                "a2": a2_c,
                "b1": b1_c,
                "mcq": len(mcq_qs),
                "short": len(short_qs),
                "total": len(questions),
                "missingMcqAnswers": miss_ans,
                "badOptionQuestions": bad_opt,
                "missingTermAnswers": miss_term_ans,
                "missingShortAnswers": miss_short_ans,
            },
            "questions": questions,
        }
        with open(os.path.join(DRAFT_DIR, f"ch{ch:02d}.json"), "w", encoding="utf-8") as f:
            json.dump(draft_obj, f, ensure_ascii=False, indent=2)

        total_term += len(term_qs)
        total_a1 += a1_c
        total_a2 += a2_c
        total_b1 += b1_c
        total_short += len(short_qs)
        total_missing_ans += len(miss_ans)
        total_bad_opts += len(bad_opt)
        summary.append(draft_obj["stats"])

        print(f"C{ch:02d} | {len(term_qs):4d} {a1_c:4d} {a2_c:4d} {b1_c:4d} {len(short_qs):5d} {len(questions):5d} | {len(miss_ans):7d} {len(bad_opt):6d} | {' '.join(gaps) if gaps else 'OK'}")
        if miss_ans:
            print(f"     missing MCQ ans: {miss_ans}")
        if bad_opt:
            print(f"     bad options: {bad_opt[:12]}")

    print("-" * 85)
    grand = total_term + total_a1 + total_a2 + total_b1 + total_short
    print(f"TOT | {total_term:4d} {total_a1:4d} {total_a2:4d} {total_b1:4d} {total_short:5d} {grand:5d} | {total_missing_ans:7d} {total_bad_opts:6d}")

if __name__ == "__main__":
    main()

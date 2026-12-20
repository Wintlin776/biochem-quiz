---
version: 1
slug: "index-html"
primary_target: "index.html"
related_targets: ["histology/index.html"]
---

# Surface Brief: Biochemistry & Histology Quiz Shell

- Scope: `/` (`index.html`, `styles.css`) and `/histology/` (`histology/index.html`, `histology/styles.css`)
- Visitor mode: Operate
- Audience & task: Medical undergraduates alternating between mobile (390px) and desktop (1280px+) in both daylight and low-light environments, practicing MCQs, multi-select, bilingual histology items, definitions, and short-answer questions with local memory and D1 cloud sync.
- Constraints: Preserve 100% of existing DOM IDs, JS logic, D1/KV sync, offline `file://` support, bilingual switcher, multi-select controls, sticky bottom nav footer, tables, math fractions, and figures. Local files only (no git push yet).

## Direction contract

THESIS: A Swiss scientific monograph and university lecture-timetable workbench where Biochemistry and Histology share one razor-sharp hairline grid and unmistakable dark discipline navigation rail, refusing soft cream SaaS cards and blurry drop shadows.

OWN-WORLD: Architectural cool paper ground (`#F4F6F5` biochem / `#F5F4F8` histology; obsidian `#0B1214` / `#0E0B16` in dark mode), committed dark discipline-colored left rail (`#0E3A3D` deep mineral pine for Biochemistry, `#2B1D47` deep aubergine-indigo for Histology), `1px` crisp structural hairlines (`#D5DBD8` / `#D6D2DF`), precision `2px–4px` radii, flat elevation without fuzzy shadows, tight grotesque Chinese/Latin UI stack with `tabular-nums`, and dual-channel mastery encoding (solid / dashed / double structural borders reinforcing emerald/amber/crimson state colors). Signature move: a compact monograph plate coordinate strip across the top of each question sheet (`CH02 · A1 · 021`) paired with cell-aligned answer-sheet index grids and flush right-aligned progress ratios.

STORY: Students immediately recognize which discipline they are in by the solid colored rail, read dense stems, equations, tables, and bilingual English/Chinese histology lines effortlessly, track mastery at a glance across both hue and border weight, and jump between questions with zero scrolling friction.

FIRST VIEWPORT: Full-height 3-column workbench on desktop (and clean 2-row header + sticky full-width bottom nav on 390px mobile): crisp topbar with search and single-line utilities, solid dark-discipline left navigation rail housing the 6 learning modes and collapsible chapter index with flush right-aligned ratios, centered open monograph reading column with top coordinate header, crisp stacked options/subjective/bilingual controls, and right hairline-ruled stats + cell-aligned answer sheet grid. Primary action (`下一题` / `显示答案` / `开始刷题`) sits in solid discipline ink with zero decorative shadow bloat.

FORM: Swiss scientific monograph and timetable grid (position 4 of 7, assigned). SEED REFERENCE: seed:b652a53e1eeac5d9.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.

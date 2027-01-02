# AGENTS.md — Shared Collaboration Guide (Antigravity & Codex)

This file is the single source of truth for AI coding agents working in `Wintlin776/biochem-quiz` (Antigravity local, Antigravity cloud / Remote Agents, and Codex).

**MANDATORY**: Read [MEMORY.md](MEMORY.md) (two parts: Part 1 chronological PR/commit log where latest entries supersede earlier ones, and Part 2 project compatibility lessons/constraints) **in full before starting any task**, and **update [MEMORY.md](MEMORY.md) on every change/PR** (append to Part 1 timeline, and update Part 2 whenever compatibility lessons or constraints change). Keep [AGENT.md](AGENT.md) consistent with this guide.

## 1. Project & Deployment

- **Updates**: Prioritize the latest deployment on navigation and refresh. Use the build-generated release marker to offer a refresh in open tabs. Never force a reload or clear user storage. Preserve the existing fallback where practical. Full offline parity is no longer a release requirement. Do not require a network connection for already loaded content.
- **Cache checks**: Cover new static paths in `_headers` and verify browser and Cloudflare revalidation with `node scripts/test-headers.mjs`. Check the deployed build locally using `python3 scripts/serve.py` after building.

- **App**: Medical quiz web app for Biochemistry & Molecular Biology, Histology & Embryology, and Medical Immunology, with a shared portal and admin console.
- **Stack**: Plain static HTML/CSS/JS, assembled into a clean public `dist/` output directory via `node scripts/build-dist.mjs` for Cloudflare Pages deployment.
- **Hosting**: Cloudflare Pages with Pages Functions (`functions/` at repo root) and D1 binding `SYNC_DB` (configure project name, production URL, D1 database, **Build command**: `node scripts/build-dist.mjs`, and **Build output directory**: `dist` in the Cloudflare dashboard).
- **Auto-Deploy**: Pushing to `main` automatically triggers a production Cloudflare Pages deployment.

## 2. Multi-Agent Collaboration Workflow

Agents do not share live chat transcripts, so coordinate strictly through GitHub:

1. **Use branches + PRs for non-trivial changes**: Avoid concurrent direct pushes to `main`. Open a feature branch/PR when running parallel tasks across Antigravity and Codex.
2. **Divide by file boundaries**: Avoid having two agents simultaneously edit the same large file (`portal.css`, `app.js`, `course-config.js`, `ai-tutor.js`, or `functions/api/ai.js`).
3. **Document handoffs in PR/commit messages**: Include changed files, exact verification commands run (with results), and any required env vars or D1 schema migrations.
4. **Antigravity mandatory rule (`in-your-own-words`)**: Before acting on any non-trivial request, Antigravity must first restate in its own words what it understands the user's goals are and what problem they are trying to solve.
5. **Question bank schema changes require iOS/Web compatibility & Chinese owner-approval title**: Whether working from a cloud agent or opening a new PR, every change must keep the question bank (and vocab bank) structure simultaneously readable by both the iOS app and the web app. Any PR from another collaborator or agent that modifies the question bank structure (adding, renaming, or removing fields; changing field value types or semantics; or changing `manifest.json` / `shards/*.json` layout or path patterns) **MUST explicitly state in Chinese in the PR title that repository owner approval is required** (e.g., include `【修改题库结构-需仓库主同意】` or `修改题库结构，需要仓库主同意`), document the exact schema diff and iOS + Web compatibility plan in the PR description, and wait for explicit approval from the repository owner before merging.
6. **Mandatory `MEMORY.md` read & update on every change (Timeline + Compatibility Lessons)**: Before starting any work, every agent (local or cloud) and collaborator MUST read [MEMORY.md](MEMORY.md) in full (both Part 1 chronological log and Part 2 project compatibility experience). Every change (code, config, question bank, or docs — whether direct commit or PR) MUST append a new chronological entry to Part 1 of [MEMORY.md](MEMORY.md) (date, PR number or branch/commit identifier, key changes, and lasting decisions/impacts) and update Part 2 whenever new cross-platform, browser, data/sync, or deployment compatibility lessons or constraints are introduced or revised. Never record passphrases, secrets, tokens, or user study data in `MEMORY.md`.

## 3. Repository Map

- **Shared Tokens & Primitives**: `shared.css` holds the shared light/dark design tokens, base resets, focus rings, and shared modal, sync-input, and button primitives loaded before `portal.css` or `styles.css`.
- **Portal & Admin Console**: `index.html`, `admin.html`, `admin.js`, `portal.css`
- **Shared quiz frontend** — `app.js` handles practice, exams, local progress, and sync. `styles.css` provides shared quiz layout and page-specific overrides on top of `shared.css`. `course-config.js` registers course metadata and presentation options. `course-loader.js` loads manifests, chapter shards, and the fallback bundle.
- **Course entry pages** — `biochem.html`, `histology/index.html`, and `immunology/index.html` retain course titles, metadata, and branding. All course entry pages load the shared navy theme from `shared.css` followed by `styles.css`.
- **Shared AI Tutor & Vendored KaTeX**: `ai-tutor.js`, `vendor/katex/` (self-hosted KaTeX + `mhchem` with `woff2` fonts — **keep self-hosted, do not swap to a CDN**)
- **Cloudflare Pages Functions**:
  - `functions/_middleware.js` (returns `404` on the public site for internal repo docs, `scripts/`, `data/raw/`, `functions/`, and dotfiles except `/.well-known/`)
  - `functions/_lib/accounts.js` (passphrase accounts, quota, activity helpers)
  - `functions/_lib/sync.js` provides D1 incremental sync. The three route adapters set course identity and namespace.
  - `functions/api/ai.js` (Gemini Interactions API SSE streaming proxy + rate limiting)
  - `functions/api/admin.js` (admin CRUD, permissions, usage & activity logs)
  - `functions/api/passphrase-apply.js` (self-service pending queue application)
- **Schema & Automated Tests**: `scripts/d1-schema.sql`, `scripts/test-sync.mjs`, `scripts/test-ai.mjs`, `scripts/test-admin.mjs`
- **Specs & Docs**: `DESIGN.md`, `PRODUCT.md`, `README.md`

## 4. Security & Production Guardrails (Mandatory)

- **Never touch production D1 during testing**: Real users and activity exist in `passphrase_accounts`, `sync_users`, `sync_records`, and `activity_logs`. Test exclusively against in-memory SQLite (`scripts/test-*.mjs`) or local mock HTTP servers.
- **Zero secret leaks**: Never hardcode, commit, log, or echo `GEMINI_API_KEY` or plaintext user/admin passphrases. Preserve `scrubSecret()`, strict CORS Origin allowlist, security headers (`nosniff`, `no-referrer`, `no-store`, `Vary: Origin`), and multi-layer atomic D1 rate limiting in `functions/api/ai.js`.
- **Passphrase model**: Server stores only SHA-256 hashes and masked `key_hint` (never plaintext passphrases). Preserve `DISABLE_NEW_SYNC_KEYS=1` enforcement, the pending-application queue cap (`MAX_PENDING_APPLICATIONS`, default 3), and the single passphrase entry on `index.html` (`medical_quiz_shared_sync_key_v1`).

## 5. Technical Invariants & Known Pitfalls (Do Not Regress)

- **Question Bank Cross-Platform Compatibility (iOS & Web — Mandatory)**:
  - Both the web frontend (`course-loader.js`, `app.js`, `vocab/vocab.js`) and the iOS client read the same static JSON question/vocab files (`manifest.json` and `shards/*.json`). All cloud agents and PRs must keep the question bank structure readable by both iOS and Web simultaneously.
  - Keep each course's `data/manifest.json` and `data/shards/ch{num}.json` (and `vocab/data/manifest.json` + `vocab/data/shards/{subject}.json`) valid pure JSON and synchronized with `data/questions.js` via `python3 scripts/build_shards.py`. Never introduce JS-only syntax or web-only runtime assumptions into the data format.
  - Preserve existing field names and JSON types for strongly-typed iOS (`Codable`) decoding: manifest `{ meta, chapters, shardPattern }` (`chapter` integer, `title` string, `subtopics` string array); question items (`id`/`type`/`stem` required strings; `chapter`/`num`/`page` integers; `options`/`optionsEn` string-to-string objects, never arrays; `answer`/`answerEn`/`explanation`/`explanationEn`/`stemEn`/`subType`/`groupId`/`groupPrompt`/`subtopic` strings; `answerRecovered` boolean; `images` array of resolvable relative asset paths).
  - Any PR from another collaborator or agent that modifies the question bank structure must state in Chinese in the PR title that repository owner approval is required (e.g., `【修改题库结构-需仓库主同意】`) and must not be merged without the repository owner's explicit approval.
- **Design Tokens** — Follow `DESIGN.md` for the shared navy palette, flat layout, and WCAG AA contrast in light and dark modes.
- **Responsive Layout**:
  - Zero horizontal overflow on mobile `390×844` (`scrollWidth <= innerWidth`).
  - Keep mobile inputs at `font-size: 16px` to prevent iOS Safari auto-zoom on focus.
  - Keep bottom safe-area padding (`env(safe-area-inset-bottom)`) on mobile screens for iOS Safari's floating bar.
  - In `admin.html`, keep the 2-column mobile account row layout for `#accountsTbody tr` on `<= 760px` and keep desktop `.admin-main` aligned with `.portal-header-inner` (`max-width: 1060px`).
- **Text Selection & Copying**: Keep MCQ options as `<div class="option-btn" role="button">` (not `<button>`) with drag-selection guards and `user-select: text` so Safari/mobile users can select and copy question text.
- **AI Tutor (`ai-tutor.js`, `functions/api/ai.js`)**:
  - Collapsible right sidebar (`<aside class="sidebar-ai">`), hidden during mock exams, spoiler-free guidance before answer reveal.
  - `htmlToReadableText()` must handle `DocumentFragment` (`nodeType === 11`) and `<sub>`/`<sup>` safely without blank output or infinite recursion.
  - Streaming Markdown + KaTeX `parseBlocks()` must not infinite-loop on partial lines (e.g., incomplete `|` table headers or `### ` headings). Keep bounded `KATEX_CACHE` and rAF/60ms streaming throttle.
  - Keep `max_output_tokens` generous (`16384` default; `32768` for `gemini-4-neon`) because thinking tokens count against the output budget; preserve the 12s SSE `: keep-alive` heartbeat and the `incomplete` continuation button.
- **Performance**: Keep lazy `SEARCH_INDEX`, pre-grouped `CHAPTER_QUESTIONS`, event delegation on `#chapterTree`/`#questionGrid`, lazy `renderRightSheet()`, and debounced `#notePreview`.

## 6. Verification Commands

Run these before committing or merging:

```bash
# Syntax check
for file in admin.js ai-tutor.js app.js course-config.js course-loader.js functions/_lib/sync.js; do
  node --check "$file" || exit 1
done

# In-memory SQLite unit tests (no network, no production D1 access)
node scripts/test-sync.mjs
node scripts/test-ai.mjs
node scripts/test-admin.mjs
node scripts/test-middleware.mjs
node scripts/test-build-dist.mjs
node scripts/test-headers.mjs
node scripts/test-update.mjs

# Build & verify clean public asset directory (dist/)
node scripts/build-dist.mjs
```

- **UI verification**: Check both `390×844` (light & dark) and `1440×900` with zero horizontal overflow.
- **Git push tip** (if HTTP/2 stalls in constrained networks):
  ```bash
  git -c http.version=HTTP/1.1 -c http.postBuffer=52428800 push origin main
  ```

## 7. Add a Course

1. **Choose a permanent course ID.** Use a lowercase slug such as `pathology` for `pathology/`, `data-course="pathology"`, the config key, and the sync adapter. Progress, sync configuration, and question language use `<id>_quiz_memory_v1`, `<id>_quiz_sync_cfg_v1`, and `<id>_question_language`. Backups store the same course ID. Keep IDs stable after release.
2. **Reuse a course entry page.** Start with `histology/index.html`. Set its `data-course`, title, metadata, favicon, and visible branding. Keep the shared quiz elements and IDs. Load the shared `../shared.css` before `../styles.css`, and keep the deferred script order from the template. Load AI and materials through `script-loader.js` on demand. Keep `holiday-gate.js` after `app.js`. Use the shared palette for new courses. Keep quiz behavior and layout in the shared files.
3. **Register presentation in `course-config.js`.** Supply `name`, `globalKey`, `filters`, and `parts`. The filter keys match question `type` or `subType`. The `parts` array follows one-based chapter part numbers for exam scopes. Enable `bilingual` and `showSourcePage` only when the dataset and page support them. Set `multiSelectLabel` for exams with X-type questions. The course switcher reads the registry automatically.
4. **Build and verify the question bank.** Add `<id>/data/questions.js` assigning the configured global key to an object containing `meta`, `chapters`, and `questions`. Use stable question IDs, matching chapter numbers, and the existing question fields. Store X-type answers as sorted option letters, such as `AC`. Register the directory in `scripts/build_shards.py` and run `python3 scripts/build_shards.py`. Review the generated manifest and shards. Keep the source bundle for shard generation and fallback. Keep the generated manifest and chapter shards readable by both iOS and Web; any schema change requires the Chinese repository-owner approval notice in the PR title (see Sections 2 and 5).
5. **Wire the portal and Cloudflare routes.** Add the course card and its entry in the portal registry in `index.html`. Copy a thin sync adapter from `functions/histology/api/sync.js` into `functions/<id>/api/sync.js`, setting the course ID. The default D1 owner prefix is `<id>:v1:`; keep the existing Biochemistry `sync:v1:` namespace and its legacy KV migration. Register `/<id>/api/*` in `_routes.json` and apply the course asset cache rules in `_headers`. Keep raw source files out of public paths.
6. **Integrate AI Tutor and admin.** Update the course handling in `ai-tutor.js` and `functions/api/ai.js`, including the course label, prompt, and asset allowlist when the course has images. Update progress totals and account cleanup in `functions/api/admin.js` and the display in `admin.js`. Preserve the shared passphrase and per-course owner isolation. Review legacy-account compatibility if the course can contain pre-existing accounts.
7. **Verify before merge.** Run the suite above against in-memory SQLite and add the new route to the course isolation assertions. Open the new entry over local HTTP. Check navigation, question filters, answer grading, backup and restore, auto-advance, exam scopes, and mobile light and dark layouts. Use local stubs for network-dependent UI.

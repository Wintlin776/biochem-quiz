# AGENTS.md — Shared Collaboration Guide (Antigravity & Codex)

This file is the single source of truth for AI coding agents working in `Wintlin776/biochem-quiz` (Antigravity local, Antigravity cloud / Remote Agents, and Codex).

## 1. Project & Deployment

- **App**: Medical quiz web app for Biochemistry & Molecular Biology, Histology & Embryology, and Medical Immunology, with a shared portal and admin console.
- **Stack**: Plain static HTML/CSS/JS with offline support via `<script src="data/questions.js">`, assembled into a clean public `dist/` output directory via `node scripts/build-dist.mjs` for Cloudflare Pages deployment.
- **Hosting**: Cloudflare Pages with Pages Functions (`functions/` at repo root) and D1 binding `SYNC_DB` (configure project name, production URL, D1 database, **Build command**: `node scripts/build-dist.mjs`, and **Build output directory**: `dist` in the Cloudflare dashboard).
- **Auto-Deploy**: Pushing to `main` automatically triggers a production Cloudflare Pages deployment.

## 2. Multi-Agent Collaboration Workflow

Agents do not share live chat transcripts, so coordinate strictly through GitHub:

1. **Use branches + PRs for non-trivial changes**: Avoid concurrent direct pushes to `main`. Open a feature branch/PR when running parallel tasks across Antigravity and Codex.
2. **Divide by file boundaries**: Avoid having two agents simultaneously edit the same large file (`portal.css`, `app.js`, `course-config.js`, `ai-tutor.js`, or `functions/api/ai.js`).
3. **Document handoffs in PR/commit messages**: Include changed files, exact verification commands run (with results), and any required env vars or D1 schema migrations.
4. **Antigravity mandatory rule (`in-your-own-words`)**: Before acting on any non-trivial request, Antigravity must first restate in its own words what it understands the user's goals are and what problem they are trying to solve.

## 3. Repository Map

- **Portal & Admin Console**: `index.html`, `admin.html`, `admin.js`, `portal.css`
- **Shared quiz frontend** — `app.js` handles practice, exams, local progress, and sync. `styles.css` provides shared layout and the default theme. `course-config.js` registers course metadata and presentation options. `course-shell.js` synchronously renders the shared quiz shell (`#app`, `#dataModal`, `#lightbox`, `#toast`) before `app.js` boots. `course-loader.js` loads manifests, chapter shards, and the offline bundle.
- **Course entry pages** — `biochem.html`, `histology/index.html`, and `immunology/index.html` retain course titles, metadata, and branding. All three entry pages load the same navy theme from the shared stylesheet.
- **Shared AI Tutor & Vendored KaTeX**: `ai-tutor.js`, `vendor/katex/` (self-hosted KaTeX + `mhchem` with `woff2` fonts — **keep self-hosted/offline, do not swap to a CDN**)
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
- **Passphrase model**: Server stores only SHA-256 hashes and masked `key_hint` (never plaintext passphrases). Preserve `DISABLE_NEW_SYNC_KEYS=1` enforcement, the 10-member quota (`MAX_MEMBER_KEYS=10`), and the single passphrase entry on `index.html` (`medical_quiz_shared_sync_key_v1`).

## 5. Technical Invariants & Known Pitfalls (Do Not Regress)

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
for file in admin.js ai-tutor.js app.js course-config.js course-loader.js course-shell.js functions/_lib/sync.js; do
  node --check "$file" || exit 1
done

# In-memory SQLite unit tests (no network, no production D1 access)
node scripts/test-sync.mjs
node scripts/test-ai.mjs
node scripts/test-admin.mjs
node scripts/test-middleware.mjs
node scripts/test-build-dist.mjs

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
2. **Reuse a course entry page.** Start with `histology/index.html`. Set its `data-course`, `<title>`, metadata, and favicon. The shared quiz shell (`#app`, `#dataModal`, `#lightbox`, `#toast`) is rendered synchronously by `course-shell.js`. Load the shared `../styles.css` and load `../course-loader.js`, `../focus-manager.js`, `../ai-tutor.js`, `../course-config.js`, `../course-shell.js`, and `../app.js` in that order. Use the shared palette for new courses. Keep quiz behavior and layout in the shared files.
3. **Register presentation in `course-config.js`.** Supply `name`, `globalKey`, `filters`, `parts`, and `shell` (`brandHeading`, `searchPlaceholder`, `backHref`, `backLabel`, `backTitle`, `initialStageTitle`, `missingAnswerBadgeText`, `missingAnswerBadgeTitle`, `explanationSubtitle`). The filter keys match question `type` or `subType`. The `parts` array follows one-based chapter part numbers for exam scopes. Enable `bilingual` and `showSourcePage` only when the dataset and page support them. Set `multiSelectLabel` for exams with X-type questions. The course switcher reads the registry automatically.
4. **Build and verify the question bank.** Add `<id>/data/questions.js` assigning the configured global key to an object containing `meta`, `chapters`, and `questions`. Use stable question IDs, matching chapter numbers, and the existing question fields. Store X-type answers as sorted option letters, such as `AC`. Register the directory in `scripts/build_shards.py` and run `python3 scripts/build_shards.py`. Review the generated manifest and shards. Keep the bundle for `file://` mode.
5. **Wire the portal and Cloudflare routes.** Add the course card and its entry in the portal registry in `index.html`. Copy a thin sync adapter from `functions/histology/api/sync.js` into `functions/<id>/api/sync.js`, setting the course ID. The default D1 owner prefix is `<id>:v1:`; keep the existing Biochemistry `sync:v1:` namespace and its legacy KV migration. Register `/<id>/api/*` in `_routes.json` and apply the course asset cache rules in `_headers`. Keep raw source files out of public paths.
6. **Integrate AI Tutor and admin.** Update the course handling in `ai-tutor.js` and `functions/api/ai.js`, including the course label, prompt, and asset allowlist when the course has images. Update progress totals and account cleanup in `functions/api/admin.js` and the display in `admin.js`. Preserve the shared passphrase and per-course owner isolation. Review legacy-account compatibility if the course can contain pre-existing accounts.
7. **Verify before merge.** Run the suite above against in-memory SQLite and add the new route to the course isolation assertions. Open the new entry over local HTTP and directly via `file://`. Check navigation, question filters, answer grading, backup and restore, auto-advance, exam scopes, and mobile light and dark layouts. Use local stubs for network-dependent UI.

# AGENTS.md — Shared Collaboration Guide (Antigravity & Codex)

This file is the single source of truth for AI coding agents working in `Wintlin776/biochem-quiz` (Antigravity local, Antigravity cloud / Remote Agents, and Codex).

## 1. Project & Deployment

- **App**: Dual-discipline medical quiz web app (Biochemistry & Molecular Biology + Histology & Embryology + unified portal + passphrase/Gemini admin console).
- **Stack**: Plain static HTML/CSS/JS with **no build step** and offline support via `<script src="data/questions.js">`.
- **Hosting**: Cloudflare Pages project `biochem-quiz` (`https://biochem-quiz-alo.pages.dev`) with Pages Functions (`functions/`) and D1 binding `SYNC_DB` (`biochem-quiz-sync`).
- **Auto-Deploy**: Pushing to `main` automatically triggers a production Cloudflare Pages deployment.

## 2. Multi-Agent Collaboration Workflow

Agents do not share live chat transcripts, so coordinate strictly through GitHub:

1. **Use branches + PRs for non-trivial changes**: Avoid concurrent direct pushes to `main`. Open a feature branch/PR when running parallel tasks across Antigravity and Codex.
2. **Divide by file boundaries**: Avoid having two agents simultaneously edit the same large file (`portal.css`, `app.js`, `histology/app.js`, `ai-tutor.js`, or `functions/api/ai.js`).
3. **Document handoffs in PR/commit messages**: Include changed files, exact verification commands run (with results), and any required env vars or D1 schema migrations.

## 3. Repository Map

- **Portal & Admin Console**: `index.html`, `admin.html`, `admin.js`, `portal.css`
- **Biochemistry (Module B · Midnight Navy)**: `biochem.html`, `app.js`, `styles.css`, `data/questions.js`, `assets/`
- **Histology (Module C · Warm Coral-Orange)**: `histology/index.html`, `histology/app.js`, `histology/styles.css`, `histology/data/questions.js`
- **Shared AI Tutor & Vendored KaTeX**: `ai-tutor.js`, `vendor/katex/` (self-hosted KaTeX + `mhchem` with `woff2` fonts — **keep self-hosted/offline, do not swap to a CDN**)
- **Cloudflare Pages Functions**:
  - `functions/_middleware.js` (returns `404` on the public site for internal repo docs, `scripts/`, `data/raw/`, `functions/`, and dotfiles except `/.well-known/`)
  - `functions/_lib/accounts.js` (passphrase accounts, quota, activity helpers)
  - `functions/api/sync.js` & `functions/histology/api/sync.js` (D1 incremental sync)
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

- **Design Tokens**: Follow `DESIGN.md` — Biochem navy (`16px` radius), Histology coral-orange (`20px` radius), zero green chrome accents, WCAG AA contrast in both light and dark modes.
- **Responsive Layout**:
  - Zero horizontal overflow on mobile `390×844` (`scrollWidth <= innerWidth`).
  - Keep mobile inputs at `font-size: 16px` to prevent iOS Safari auto-zoom on focus.
  - Keep bottom safe-area padding (`env(safe-area-inset-bottom)`) on mobile screens for iOS Safari's floating bar.
  - In `admin.html`, keep the 2-column vertical card layout for `#accountsTbody tr` on `<= 760px` and keep desktop `.admin-main` aligned with `.portal-header-inner` (`max-width: 1060px`).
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
node --check admin.js ai-tutor.js app.js histology/app.js

# In-memory SQLite unit tests (no network, no production D1 access)
node scripts/test-sync.mjs
node scripts/test-ai.mjs
node scripts/test-admin.mjs
```

- **UI verification**: Check both `390×844` (light & dark) and `1440×900` with zero horizontal overflow.
- **Git push tip** (if HTTP/2 stalls in constrained networks):
  ```bash
  git -c http.version=HTTP/1.1 -c http.postBuffer=52428800 push origin main
  ```

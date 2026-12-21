# Design System — Dual-Discipline Medical Academy

## Aesthetic & Theme Identity

A calm, modern, rounded medical-academy workbench tailored for high-frequency exam prep across desktop and mobile in both daylight and low-light environments. Every surface uses gentle rounded corners, crisp light sidebars, zero green chrome accents, zero harsh double borders, and high WCAG AA contrast (`>= 4.5:1`) everywhere. Both disciplines now support **Chinese / English / Bilingual (`中文` / `English` / `中英对照`)** question switching with bilingual full-text search.

## Dual-Discipline Color Tokens

### Portal Homepage (`index.html`, `portal.css`)
- Shares the cool neutral paper ground (`#F4F5F8` light / `#0C1018` dark) and presents both disciplines side by side using their respective brand palettes: **Module B Midnight Navy** for Biochemistry (`16px` radius) and **Module C Warm Coral-Orange** for Histology (`20px` radius).

### Biochemistry — Module B: Midnight Navy Academy (`biochem.html`, `styles.css`)
- **Light**: `--bg: #F4F5F8`, `--surface: #FFFFFF`, `--surface-2: #ECEDF3`, `--rail-bg: #F9FAFC`, `--ink: #111827`, `--ink-2: #374151`, `--muted: #5B6472`, `--border: #E0E3EB`, `--border-strong: #C6CCD8`, `--accent: #1E3A8A`, `--accent-hover: #172D6B`, `--accent-soft: #EBF0FA`, `--accent-border: #B3C5EA`, `--accent-ink: #1E3A8A`.
- **Dark**: `--bg: #0C1018`, `--surface: #141A26`, `--surface-2: #1D2535`, `--rail-bg: #101520`, `--ink: #F3F4F6`, `--ink-2: #D1D5DB`, `--muted: #9CA3AF`, `--border: #252F42`, `--border-strong: #37455E`, `--accent: #93B4F8`, `--accent-soft: rgba(147,180,248,0.14)`, `--accent-border: rgba(147,180,248,0.4)`, `--accent-ink: #B7CEF9`, `--on-accent: #0B152B`.
- **Radii**: `--radius: 16px`, nav dock `14px`, option card `11px`, `--radius-sm: 10px`, cell & badge `8px`.

### Histology — Module C: Warm Coral-Orange (`histology/index.html`, `histology/styles.css`)
- **Light**: `--bg: #FAF6F2`, `--surface: #FFFFFF`, `--surface-2: #F4EDE6`, `--surface-3: #EAE0D6`, `--rail-bg: #FDFBF9`, `--ink: #271E1A`, `--ink-2: #52423A`, `--muted: #6E5C52`, `--border: #EAE0D7`, `--border-strong: #D6C6B8`, `--accent: #C24B27`, `--accent-hover: #A63D1D`, `--accent-soft: #FDF0EB`, `--accent-border: #F2C3B2`, `--accent-ink: #A63D1D`, `--on-accent: #FFFFFF`.
- **Dark**: `--bg: #161210`, `--surface: #201A17`, `--surface-2: #2B231F`, `--surface-3: #362C27`, `--rail-bg: #1A1512`, `--ink: #F5EFEA`, `--ink-2: #D4C5BB`, `--muted: #A39084`, `--border: #332A24`, `--border-strong: #4A3D35`, `--accent: #F48C6B`, `--accent-hover: #F7A58A`, `--accent-soft: rgba(244,140,107,0.14)`, `--accent-border: rgba(244,140,107,0.38)`, `--accent-ink: #F9B199`, `--on-accent: #24100A`.
- **Radii**: `--radius: 20px`, nav dock `16px`, option card `14px`, answer panel & stat cell `14px`, `--radius-sm: 12px`, option key / badge / grid cell `10px`.

### Medical Immunology — Module D: Royal Plum (`immunology/index.html`, `immunology/styles.css`)
- **Light**: `--bg: #F6F4FA`, `--surface: #FFFFFF`, `--surface-2: #EFEBF5`, `--surface-3: #E5DFEE`, `--rail-bg: #FAF8FD`, `--ink: #1D1726`, `--ink-2: #433754`, `--muted: #655878`, `--border: #E4DDEC`, `--border-strong: #CEC3DC`, `--accent: #6D28D9`, `--accent-hover: #5B21B6`, `--accent-soft: #F3EEFC`, `--accent-border: #CEBBF2`, `--accent-ink: #5B21B6`, `--on-accent: #FFFFFF`.
- **Dark**: `--bg: #110E18`, `--surface: #1A1525`, `--surface-2: #241D33`, `--surface-3: #2E2542`, `--rail-bg: #14101D`, `--ink: #F3EFF9`, `--ink-2: #D3C9E2`, `--muted: #A193B8`, `--border: #2F2640`, `--border-strong: #46395F`, `--accent: #C4B5FD`, `--accent-hover: #DDD6FE`, `--accent-soft: rgba(196,181,253,0.14)`, `--accent-border: rgba(196,181,253,0.38)`, `--accent-ink: #DDD6FE`, `--on-accent: #1A0F2E`.
- **Radii**: `--radius: 18px`, nav dock `15px`, option card `12px`, `--radius-sm: 11px`, option key / badge / grid cell `9px`.

### Semantic States (Shared)
- **Light**: `--good: #15803D` / `#ECFDF3`, `--bad: #B91C1C` / `#FEF2F2`, `--mid: #B45309` / `#FFFBEB`.
- **Dark**: `--good: #4ADE80`, `--bad: #F87171`, `--mid: #FBBF24`.

## Typography & Elevation

- UI font stack: `"PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`; numeric data uses `font-variant-numeric: tabular-nums`.
- Elevation: subtle offset shadows (`--shadow-sm`, `--shadow-md`, `--shadow-lg`) without zero-offset halos.

# Medical Quiz Design System

## Update notice

Show a compact, accessible notice when a newer release is available. Offer refresh and dismissal without taking focus or interrupting an exam. Keep the notice inside the mobile safe area and hide it in print. A failed version check must leave the current screen usable.

## Controls

Use arrows for previous and next, and `AI` for the tutor. Prefer a single recognizable icon with an accessible name for familiar actions. Keep visible labels for ambiguous choices and irreversible actions. Avoid repeating instructions that the controls already convey.

## Layout

- The portal course entries are the site's cards. Use a consistent surface, corner radius, and primary action across subjects.
- Display headings, statistics, chapter lists, questions, explanations, and exam results directly on the page. Use spacing and dividers to separate sections.
- Preserve clear interactive boundaries for inputs, switches, dialogs, and question states. Header actions share the background at rest and gain a border and subtle shadow on pointer hover. Keep a visible keyboard focus ring.
- Chapter groups start collapsed. Show the current chapter's group in the desktop sidebar. Use native chapter and question-type selects in the mobile quiz.
- Keep question text and answer options selectable. Use the existing semantic feedback for selected, correct, incorrect, and uncertain answers.

## Color and Typography

- All courses, the portal, and the admin console share the navy light/dark tokens and base UI primitives in `shared.css`, with surface-specific rules in `styles.css` and `portal.css`.
- The light palette uses `#F4F5F8` for the page, `#111827` for primary text, and `#1E3A8A` for the accent.
- The dark palette uses `#0C1018` for the page, `#F3F4F6` for primary text, and `#93B4F8` for the accent.
- Distinguish subjects by name only, without discipline icons. Use the semantic colors for progress status, warnings, and answer feedback.
- Use the shared Chinese system font stack. Set progress counts and percentages in tabular figures.

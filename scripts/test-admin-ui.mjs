import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const adminHtml = readFileSync(path.join(repoRoot, "admin.html"), "utf8");
const adminJs = readFileSync(path.join(repoRoot, "admin.js"), "utf8");
const portalCss = readFileSync(path.join(repoRoot, "portal.css"), "utf8");

// 1. admin.html structure checks
assert.match(adminHtml, /<dialog\s+id="deleteModal"\s+class="modal-dialog"/, "admin.html should define themed <dialog id=\"deleteModal\">");
assert.match(adminHtml, /id="deleteModalTitle"/, "deleteModal should have title element");
assert.match(adminHtml, /id="deleteModalDesc"/, "deleteModal should have description element");
assert.match(adminHtml, /id="deleteError"/, "deleteModal should have inline error alert element");
assert.match(adminHtml, /id="btnCloseDeleteModal"/, "deleteModal should have close button");
assert.match(adminHtml, /id="btnCancelDelete"/, "deleteModal should have cancel button");
assert.match(adminHtml, /id="btnConfirmDelete"/, "deleteModal should have confirm delete button");
assert.match(adminHtml, /id="quotaFullHint"/, "admin.html should include inline #quotaFullHint next to #remainingSlotsText");

// 2. admin.js must not use blocking window.confirm
assert.equal(/\bwindow\.confirm\s*\(/.test(adminJs), false, "admin.js must not call window.confirm");
assert.equal(/\bconfirm\s*\(/.test(adminJs), false, "admin.js must not call global confirm()");

// 3. Model display-name map checks matching ai-tutor.js
for (const [raw, label] of [
  ["gemini-helium", "Gemini Helium"],
  ["gemini-4-hydrogen", "Gemini 4 Hydrogen"],
  ["gemini-3.5-flash-lite", "Flash-Lite"],
  ["gemini-4-neon", "Gemini 4 Neon"],
]) {
  assert.ok(
    adminJs.includes(`"${raw}"`) && adminJs.includes(`"${label}"`),
    `admin.js should map ${raw} to ${label}`
  );
}

// 4. Inline patch and rollback hooks
assert.match(adminJs, /function applyAccountPatchToRow\(/, "admin.js should define applyAccountPatchToRow for in-place updates");
assert.match(adminJs, /function applyQuotaControls\(/, "admin.js should define applyQuotaControls for zero-quota gating");
assert.match(adminJs, /function focusPendingCard\(/, "admin.js should define focusPendingCard for pending review routing");
assert.match(adminJs, /data-review-pending="/, "renderAccounts should render data-review-pending for pending rows");
assert.match(adminJs, /FocusManager\.openModalDialog\(\$\("deleteModal"\)/, "delete modal should open via FocusManager.openModalDialog");
assert.match(adminJs, /FocusManager\.closeModalDialog\(deleteDialog\)/, "delete modal should close via FocusManager.closeModalDialog");

// 5. CSS token checks
assert.match(portalCss, /\.admin-quota-hint\b/, "portal.css should style .admin-quota-hint");
assert.match(portalCss, /\.admin-danger-btn\b/, "portal.css should style .admin-danger-btn");
assert.match(portalCss, /\.admin-pending-item\.is-highlighted\b/, "portal.css should style .admin-pending-item.is-highlighted");

console.log("OK: admin UI markup, no window.confirm, model display-name map, in-place patch helpers, quota gating, and themed delete dialog verified");

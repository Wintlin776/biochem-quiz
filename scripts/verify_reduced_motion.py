#!/usr/bin/env python3
"""Automated Playwright reduced-motion regression check across public pages.

Serves the built ``dist/`` directory over a local ephemeral HTTP server (with
mock ``/api/*`` and ``/favicon.ico`` responses so production D1 is never
touched) and verifies:

1. Under ``prefers-reduced-motion: reduce``:
   - Zero elements (visible or hidden, including ``::before`` / ``::after``)
     compute transition durations above ``0.01ms``.
   - Zero elements compute active keyframe animations above ``0.01ms`` or
     ``infinite`` iteration counts.
   - Zero elements compute ``scroll-behavior: smooth``.
   - ``.admin-spinner`` on ``admin.html`` renders as a static, full-opacity
     indicator beside ``#adminLoadingState`` text without infinite spinning.
   - ``.sync-pill-btn[data-state="syncing"] .sync-dot`` and
     ``.sync-btn[data-state="syncing"] .sync-dot`` render at full opacity
     without infinite pulsing.
   - Brutalist hover/active states (``.btn-primary``, ``.btn-secondary``,
     ``.option-btn``, ``.resume-btn``, ``.course-card``) compute
     ``transform: none`` while retaining non-motion visual feedback.
   - Mobile viewport (``390x844``) maintains zero horizontal overflow.
2. Under ``prefers-reduced-motion: no-preference``:
   - Default transitions, ``.admin-spinner`` animation, and brutalist hover
     transforms remain active.
"""

from __future__ import annotations

import argparse
import functools
import http.server
import json
import os
import socketserver
import sys
import threading
from pathlib import Path
from typing import Any

from playwright.sync_api import Page, sync_playwright

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DIST_DIR = REPO_ROOT / "dist"
AUDITED_PAGES = [
    "index.html",
    "biochem.html",
    "admin.html",
    "histology/index.html",
    "histology/microscopy/index.html",
]

# 0.01ms = 0.00001s; allow small floating-point tolerance (0.015ms)
MAX_REDUCED_DURATION_MS = 0.015

AUDIT_DOM_JS = """
(maxDurationMs) => {
  const parseDurationMs = (raw) => {
    if (!raw) return [0];
    return raw.split(",").map((part) => {
      const s = part.trim();
      if (!s) return 0;
      if (s.endsWith("ms")) return parseFloat(s) || 0;
      if (s.endsWith("s")) return (parseFloat(s) || 0) * 1000;
      return parseFloat(s) || 0;
    });
  };

  const describeEl = (el, pseudo) => {
    const tag = el.tagName ? el.tagName.toLowerCase() : "node";
    const id = el.id ? "#" + el.id : "";
    const cls = typeof el.className === "string" && el.className.trim()
      ? "." + el.className.trim().split(/\\s+/).slice(0, 3).join(".")
      : "";
    return `${tag}${id}${cls}${pseudo || ""}`;
  };

  const leakingTransitions = [];
  const leakingAnimations = [];
  const smoothScroll = [];

  const elements = document.querySelectorAll("*");
  for (const el of elements) {
    for (const pseudo of [null, "::before", "::after"]) {
      const cs = getComputedStyle(el, pseudo);
      if (!cs) continue;
      if (pseudo && cs.content === "none") continue;

      const tDurs = parseDurationMs(cs.transitionDuration);
      const maxT = Math.max(...tDurs);
      if (maxT > maxDurationMs) {
        leakingTransitions.push({
          selector: describeEl(el, pseudo),
          transitionDuration: cs.transitionDuration,
          transitionProperty: cs.transitionProperty,
        });
      }

      const animNames = (cs.animationName || "none")
        .split(",")
        .map((n) => n.trim())
        .filter((n) => n && n !== "none");
      if (animNames.length > 0) {
        const aDurs = parseDurationMs(cs.animationDuration);
        const maxA = Math.max(...aDurs);
        const iters = (cs.animationIterationCount || "1")
          .split(",")
          .map((n) => n.trim().toLowerCase());
        if (maxA > maxDurationMs || iters.includes("infinite")) {
          leakingAnimations.push({
            selector: describeEl(el, pseudo),
            animationName: cs.animationName,
            animationDuration: cs.animationDuration,
            animationIterationCount: cs.animationIterationCount,
          });
        }
      }

      if (!pseudo && cs.scrollBehavior === "smooth") {
        smoothScroll.push(describeEl(el, null));
      }
    }
  }

  return {
    elementCount: elements.length,
    leakingTransitions,
    leakingAnimations,
    smoothScroll,
  };
}
"""


class StaticMockHandler(http.server.SimpleHTTPRequestHandler):
    """Serves static dist files and mocks /api/* and /favicon.ico."""

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        return

    def do_GET(self) -> None:
        if self.path == "/favicon.ico":
            self.send_response(204)
            self.end_headers()
            return
        if self.path.startswith("/api/") or "/api/" in self.path.split("?", 1)[0]:
            payload = json.dumps({"ok": True, "exists": False}).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        super().do_GET()

    def do_POST(self) -> None:
        self._mock_json_ok()

    def do_PUT(self) -> None:
        self._mock_json_ok()

    def _mock_json_ok(self) -> None:
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length > 0:
            self.rfile.read(length)
        payload = json.dumps({"ok": True}).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


class ReusableTCPServer(socketserver.TCPServer):
    allow_reuse_address = True


def start_server(dist_dir: Path) -> tuple[ReusableTCPServer, int]:
    handler = functools.partial(StaticMockHandler, directory=str(dist_dir))
    server = ReusableTCPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, port


def parse_duration_ms(raw: str) -> float:
    vals = []
    for part in (raw or "0s").split(","):
        s = part.strip()
        if not s:
            vals.append(0.0)
        elif s.endswith("ms"):
            vals.append(float(s[:-2]))
        elif s.endswith("s"):
            vals.append(float(s[:-1]) * 1000.0)
        else:
            vals.append(float(s))
    return max(vals) if vals else 0.0


def assert_zero_leaks(page: Page, page_path: str) -> dict[str, Any]:
    report = page.evaluate(AUDIT_DOM_JS, MAX_REDUCED_DURATION_MS)
    if report["leakingTransitions"]:
        sample = report["leakingTransitions"][:5]
        raise AssertionError(
            f"{page_path}: found {len(report['leakingTransitions'])} leaking transitions: {sample}"
        )
    if report["leakingAnimations"]:
        sample = report["leakingAnimations"][:5]
        raise AssertionError(
            f"{page_path}: found {len(report['leakingAnimations'])} leaking animations: {sample}"
        )
    if report["smoothScroll"]:
        raise AssertionError(
            f"{page_path}: found smooth scroll-behavior on: {report['smoothScroll'][:5]}"
        )
    return report


def run_checks(dist_dir: Path, screenshots_dir: Path | None = None) -> None:
    if not dist_dir.is_dir() or not (dist_dir / "index.html").is_file():
        raise RuntimeError(
            f"Built dist directory not found at {dist_dir}. Run `node scripts/build-dist.mjs` first."
        )

    if screenshots_dir is not None:
        screenshots_dir.mkdir(parents=True, exist_ok=True)

    server, port = start_server(dist_dir)
    base_url = f"http://127.0.0.1:{port}"
    launch_kwargs: dict[str, Any] = {"headless": True, "args": ["--no-sandbox"]}
    if os.path.exists("/usr/bin/google-chrome"):
        launch_kwargs["executable_path"] = "/usr/bin/google-chrome"

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(**launch_kwargs)
            try:
                # 1. Reduced-motion desktop audit across all 5 pages
                ctx = browser.new_context(
                    viewport={"width": 1280, "height": 800},
                    reduced_motion="reduce",
                )
                page = ctx.new_page()

                for rel_path in AUDITED_PAGES:
                    page.goto(f"{base_url}/{rel_path}", wait_until="networkidle")
                    report = assert_zero_leaks(page, rel_path)
                    print(
                        f"PASS [reduce] {rel_path}: {report['elementCount']} elements checked, "
                        "0 leaking transitions, 0 leaking animations"
                    )

                # 2. Admin spinner static fallback check
                page.goto(f"{base_url}/admin.html", wait_until="networkidle")
                page.evaluate(
                    """() => {
                        document.getElementById("adminAuthGate")?.classList.add("hidden");
                        document.getElementById("adminLoadingState")?.classList.remove("hidden");
                    }"""
                )
                spinner_info = page.evaluate(
                    """() => {
                        const el = document.querySelector("#adminLoadingState .admin-spinner");
                        if (!el) return null;
                        const cs = getComputedStyle(el);
                        const rect = el.getBoundingClientRect();
                        return {
                            animationName: cs.animationName,
                            animationDuration: cs.animationDuration,
                            animationIterationCount: cs.animationIterationCount,
                            opacity: cs.opacity,
                            backgroundColor: cs.backgroundColor,
                            width: rect.width,
                            height: rect.height,
                        };
                    }"""
                )
                assert spinner_info is not None, "admin.html: .admin-spinner not found"
                assert parse_duration_ms(spinner_info["animationDuration"]) <= MAX_REDUCED_DURATION_MS, (
                    f"admin.html: .admin-spinner animationDuration leaked: {spinner_info}"
                )
                assert spinner_info["animationIterationCount"] != "infinite", (
                    f"admin.html: .admin-spinner animationIterationCount is infinite: {spinner_info}"
                )
                assert float(spinner_info["opacity"]) == 1.0, (
                    f"admin.html: .admin-spinner opacity should be 1: {spinner_info}"
                )
                assert spinner_info["width"] >= 16 and spinner_info["height"] >= 16, (
                    f"admin.html: .admin-spinner should remain visible: {spinner_info}"
                )
                assert_zero_leaks(page, "admin.html (loading state)")
                if screenshots_dir is not None:
                    page.screenshot(path=str(screenshots_dir / "admin-loading-reduced-motion.png"))
                print("PASS [reduce] admin.html .admin-spinner static loading fallback verified")

                # 3. Portal syncing dot + brutalist hover/active checks on index.html
                page.goto(f"{base_url}/index.html", wait_until="networkidle")
                page.evaluate(
                    """() => {
                        localStorage.setItem("biochem_quiz_memory_v1", JSON.stringify({
                            records: { q1: { chosen: "A", ok: true, ts: Date.now() } },
                            lastId: "q1",
                        }));
                    }"""
                )
                page.reload(wait_until="networkidle")
                page.evaluate(
                    """() => {
                        if (window.MedicalQuizTheme) window.MedicalQuizTheme.setTheme("brutalist");
                        document.documentElement.setAttribute("data-theme", "brutalist");
                        const syncBtn = document.getElementById("btnPortalSync");
                        if (syncBtn) syncBtn.setAttribute("data-state", "syncing");
                    }"""
                )

                portal_sync_info = page.evaluate(
                    """() => {
                        const probe = document.createElement("button");
                        probe.className = "sync-pill-btn";
                        probe.setAttribute("data-state", "syncing");
                        const dot = document.createElement("span");
                        dot.className = "sync-dot";
                        probe.appendChild(dot);
                        document.body.appendChild(probe);
                        const cs = getComputedStyle(dot);
                        const info = {
                            animationName: cs.animationName,
                            animationDuration: cs.animationDuration,
                            animationIterationCount: cs.animationIterationCount,
                            opacity: cs.opacity,
                            boxShadow: cs.boxShadow,
                        };
                        probe.remove();
                        return info;
                    }"""
                )
                assert portal_sync_info is not None, "index.html: .sync-pill-btn[data-state='syncing'] .sync-dot not found"
                assert parse_duration_ms(portal_sync_info["animationDuration"]) <= MAX_REDUCED_DURATION_MS, (
                    f"index.html: portal sync-dot animationDuration leaked: {portal_sync_info}"
                )
                assert portal_sync_info["animationIterationCount"] != "infinite", (
                    f"index.html: portal sync-dot iteration count is infinite: {portal_sync_info}"
                )
                assert float(portal_sync_info["opacity"]) == 1.0, (
                    f"index.html: portal sync-dot opacity should be 1: {portal_sync_info}"
                )
                print("PASS [reduce] index.html .sync-pill-btn syncing dot static fallback verified")

                # Hover .course-card and .resume-btn in brutalist theme
                course_card = page.locator(".course-card").first
                course_card.hover()
                card_style = course_card.evaluate(
                    "el => ({ transform: getComputedStyle(el).transform, boxShadow: getComputedStyle(el).boxShadow })"
                )
                assert card_style["transform"] == "none", (
                    f"index.html [brutalist]: .course-card:hover transform should be none, got {card_style}"
                )

                resume_btn = page.locator(".resume-btn").first
                if resume_btn.is_visible():
                    resume_btn.hover()
                    resume_style = resume_btn.evaluate(
                        "el => ({ transform: getComputedStyle(el).transform, boxShadow: getComputedStyle(el).boxShadow })"
                    )
                    assert resume_style["transform"] == "none", (
                        f"index.html [brutalist]: .resume-btn:hover transform should be none, got {resume_style}"
                    )
                    assert "6px 6px" in resume_style["boxShadow"], (
                        f"index.html [brutalist]: .resume-btn:hover should retain shadow feedback, got {resume_style}"
                    )

                if screenshots_dir is not None:
                    page.screenshot(path=str(screenshots_dir / "portal-brutalist-reduced-motion.png"))

                # Open sync modal to check .btn-primary and .btn-secondary in brutalist theme
                page.locator("#btnPortalSync").click()
                page.wait_for_selector("dialog.modal-dialog[open]", timeout=3000)
                for sel in ("dialog.modal-dialog[open] .btn-primary", "dialog.modal-dialog[open] .btn-secondary"):
                    loc = page.locator(sel).first
                    if loc.count() > 0 and loc.is_visible():
                        loc.hover()
                        st = loc.evaluate(
                            "el => ({ transform: getComputedStyle(el).transform, boxShadow: getComputedStyle(el).boxShadow })"
                        )
                        assert st["transform"] == "none", (
                            f"index.html [brutalist]: {sel}:hover transform should be none, got {st}"
                        )
                assert_zero_leaks(page, "index.html (brutalist + modal)")
                print("PASS [reduce] index.html brutalist hover transforms neutralized")

                # 4. Course quiz page (biochem.html): syncing dot + brutalist .option-btn:hover
                page.evaluate("() => localStorage.clear()")
                page.goto(f"{base_url}/biochem.html", wait_until="networkidle")
                page.evaluate(
                    """() => {
                        if (window.MedicalQuizTheme) window.MedicalQuizTheme.setTheme("brutalist");
                        document.documentElement.setAttribute("data-theme", "brutalist");
                        const syncBtn = document.querySelector(".sync-btn");
                        if (syncBtn) syncBtn.setAttribute("data-state", "syncing");
                    }"""
                )
                quiz_sync_info = page.evaluate(
                    """() => {
                        const dot = document.querySelector('.sync-btn[data-state="syncing"] .sync-dot');
                        if (!dot) return null;
                        const cs = getComputedStyle(dot);
                        return {
                            animationDuration: cs.animationDuration,
                            animationIterationCount: cs.animationIterationCount,
                            opacity: cs.opacity,
                        };
                    }"""
                )
                assert quiz_sync_info is not None, "biochem.html: .sync-btn[data-state='syncing'] .sync-dot not found"
                assert parse_duration_ms(quiz_sync_info["animationDuration"]) <= MAX_REDUCED_DURATION_MS, (
                    f"biochem.html: sync-dot animationDuration leaked: {quiz_sync_info}"
                )
                assert quiz_sync_info["animationIterationCount"] != "infinite", (
                    f"biochem.html: sync-dot iteration count is infinite: {quiz_sync_info}"
                )
                assert float(quiz_sync_info["opacity"]) == 1.0, (
                    f"biochem.html: sync-dot opacity should be 1: {quiz_sync_info}"
                )

                # Enter quiz view and switch to an MCQ filter so .option-btn is rendered
                home_btn = page.locator("#homeContinueBtn")
                if home_btn.count() > 0 and home_btn.is_visible():
                    home_btn.click()
                else:
                    page.locator('.mode-btn[data-mode="practice"]').first.click()
                page.wait_for_selector("#quizView:not(.hidden)", timeout=5000)
                a1_chip = page.locator('#typeFilters .chip[data-type="A1"]')
                if a1_chip.count() > 0 and a1_chip.is_visible():
                    a1_chip.click()
                page.wait_for_selector(".option-btn", timeout=5000)
                opt = page.locator(".option-btn").first
                opt.hover()
                opt_style = opt.evaluate(
                    "el => ({ transform: getComputedStyle(el).transform, backgroundColor: getComputedStyle(el).backgroundColor, boxShadow: getComputedStyle(el).boxShadow })"
                )
                assert opt_style["transform"] == "none", (
                    f"biochem.html [brutalist]: .option-btn:hover transform should be none, got {opt_style}"
                )
                assert "4px 4px" in opt_style["boxShadow"], (
                    f"biochem.html [brutalist]: .option-btn:hover should retain 4px 4px shadow feedback, got {opt_style}"
                )
                assert_zero_leaks(page, "biochem.html (quiz view + brutalist)")
                if screenshots_dir is not None:
                    page.screenshot(path=str(screenshots_dir / "biochem-brutalist-reduced-motion.png"))
                print("PASS [reduce] biochem.html syncing dot and brutalist .option-btn:hover verified")

                ctx.close()

                # 5. Mobile 390x844 horizontal overflow & reduced-motion check
                mobile_ctx = browser.new_context(
                    viewport={"width": 390, "height": 844},
                    reduced_motion="reduce",
                )
                m_page = mobile_ctx.new_page()
                for rel_path in AUDITED_PAGES:
                    m_page.goto(f"{base_url}/{rel_path}", wait_until="networkidle")
                    overflow = m_page.evaluate(
                        "() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth })"
                    )
                    assert overflow["scrollWidth"] <= overflow["innerWidth"], (
                        f"Mobile 390x844 horizontal overflow on {rel_path}: {overflow}"
                    )
                    assert_zero_leaks(m_page, f"{rel_path} (390x844)")
                if screenshots_dir is not None:
                    m_page.goto(f"{base_url}/index.html", wait_until="networkidle")
                    m_page.screenshot(path=str(screenshots_dir / "portal-mobile-390x844-reduced-motion.png"))
                mobile_ctx.close()
                print("PASS [reduce] 390x844 zero horizontal overflow verified across all 5 pages")

                # 6. Control check: prefers-reduced-motion: no-preference preserves normal motion
                normal_ctx = browser.new_context(
                    viewport={"width": 1280, "height": 800},
                    reduced_motion="no-preference",
                )
                n_page = normal_ctx.new_page()
                n_page.goto(f"{base_url}/admin.html", wait_until="networkidle")
                n_page.evaluate(
                    """() => {
                        document.getElementById("adminAuthGate")?.classList.add("hidden");
                        document.getElementById("adminLoadingState")?.classList.remove("hidden");
                    }"""
                )
                normal_spinner = n_page.evaluate(
                    """() => {
                        const el = document.querySelector("#adminLoadingState .admin-spinner");
                        const cs = getComputedStyle(el);
                        return {
                            animationDuration: cs.animationDuration,
                            animationIterationCount: cs.animationIterationCount,
                        };
                    }"""
                )
                assert parse_duration_ms(normal_spinner["animationDuration"]) >= 700, (
                    f"no-preference control failed for .admin-spinner: {normal_spinner}"
                )
                assert normal_spinner["animationIterationCount"] == "infinite", (
                    f"no-preference control failed for .admin-spinner iteration count: {normal_spinner}"
                )

                n_page.goto(f"{base_url}/index.html", wait_until="networkidle")
                n_page.evaluate(
                    """() => {
                        localStorage.setItem("biochem_quiz_memory_v1", JSON.stringify({
                            records: { q1: { chosen: "A", ok: true, ts: Date.now() } },
                            lastId: "q1",
                        }));
                    }"""
                )
                n_page.reload(wait_until="networkidle")
                n_page.evaluate(
                    """() => {
                        if (window.MedicalQuizTheme) window.MedicalQuizTheme.setTheme("brutalist");
                        document.documentElement.setAttribute("data-theme", "brutalist");
                    }"""
                )
                n_resume = n_page.locator(".resume-btn").first
                if n_resume.is_visible():
                    n_resume.hover()
                    n_transform = n_resume.evaluate("el => getComputedStyle(el).transform")
                    assert n_transform != "none", (
                        f"no-preference control: brutalist .resume-btn:hover should keep translate shift, got {n_transform}"
                    )
                normal_ctx.close()
                print("PASS [no-preference] control check verified standard animations and brutalist hover shifts")

            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify reduced-motion CSS guardrail with Playwright.")
    parser.add_argument(
        "--dist-dir",
        type=Path,
        default=DEFAULT_DIST_DIR,
        help="Path to built dist directory (default: <repo>/dist)",
    )
    parser.add_argument(
        "--screenshots-dir",
        type=Path,
        default=None,
        help="Optional directory to save verification PNG screenshots",
    )
    args = parser.parse_args()
    run_checks(args.dist_dir, args.screenshots_dir)
    print("OK: reduced-motion regression verification passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""Serve the static quiz locally without retaining old responses."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "dist"


class QuizHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def send_head(self):
        # A same-second edit can otherwise return 304 from the Python server.
        del self.headers["If-Modified-Since"]
        return super().send_head()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


if __name__ == "__main__":
    if not (ROOT / "assets/version.json").is_file():
        raise SystemExit("Run node scripts/build-dist.mjs first.")
    with ThreadingHTTPServer(("127.0.0.1", 3000), QuizHandler) as server:
        print("http://127.0.0.1:3000/", flush=True)
        server.serve_forever()

"""The Office converter (PLAN P41-05, docs/deploy.md "Office previews"): one Office file in, one PDF out, through LibreOffice without a window.

  GET  /health               answers at once, also while a file is being converted
  POST /convert?ext=docx     the file's bytes as the body (Content-Length required); answers application/pdf

Refusals: 400 no length, 404 unknown path, 413 too large, 415 a type it does not convert, 422 the file could not be converted, 503 busy (try again).

One file is converted at a time and a few may wait. Every conversion has its own directory and LibreOffice profile, removed afterwards, and is killed when it
takes too long. The pod has no secret, no service account and no way out, and a read-only root: a hostile document finds nothing and reaches nobody.
"""

import logging
import os
import shutil
import signal
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

EXTENSIONS = {"doc", "docx", "odt", "rtf", "xls", "xlsx", "ods", "ppt", "pptx", "odp"}
MAX_BYTES = int(os.environ.get("OFFICE_MAX_BYTES", str(52 * 1024 * 1024)))
MAX_PDF_BYTES = 100 * 1024 * 1024
TIMEOUT_S = int(os.environ.get("OFFICE_TIMEOUT_SECONDS", "90"))
PORT = int(os.environ.get("PORT", "8000"))
# One converts and up to this many wait.
WAITING = 4
PROFILE_SETTINGS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "registrymodifications.xcu")

log = logging.getLogger("office")
logging.basicConfig(level=os.environ.get("LOG_LEVEL", "info").upper(), format="%(asctime)s %(levelname)s %(message)s")

queue = threading.BoundedSemaphore(1 + WAITING)
working = threading.Lock()


def convert(directory: str, source: str) -> str | None:
    """The path of the PDF made from `source`, or None when LibreOffice made none in time."""
    profile = os.path.join(directory, "profile")
    os.makedirs(os.path.join(profile, "user"))
    shutil.copyfile(PROFILE_SETTINGS, os.path.join(profile, "user", "registrymodifications.xcu"))
    out = os.path.join(directory, "out")
    command = [
        "soffice", "--headless", "--invisible", "--nologo", "--norestore", "--nolockcheck", "--nodefault", "--nofirststartwizard",
        f"-env:UserInstallation=file://{profile}", "--convert-to", "pdf", "--outdir", out, source,
    ]
    # its own process group, so a stuck conversion is ended with everything it started
    process = subprocess.Popen(command, cwd=directory, env={**os.environ, "HOME": directory}, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    try:
        process.wait(timeout=TIMEOUT_S)
    except subprocess.TimeoutExpired:
        log.warning("conversion stopped after %s s", TIMEOUT_S)
        return None
    finally:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        process.wait()
    made = os.path.join(out, "input.pdf")
    return made if os.path.isfile(made) and 0 < os.path.getsize(made) <= MAX_PDF_BYTES else None


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "office"
    sys_version = ""
    # a caller that stops sending is let go
    timeout = 60

    def log_message(self, format: str, *args: object) -> None:  # noqa: A002 (the name is the base class's)
        log.debug(format, *args)

    def answer(self, status: int, text: str) -> None:
        body = text.encode()
        # a refusal may leave the body unread, so the connection is not used again
        self.close_connection = True
        self.send_response(status)
        self.send_header("content-type", "text/plain; charset=utf-8")
        self.send_header("content-length", str(len(body)))
        self.send_header("connection", "close")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if urlsplit(self.path).path == "/health":
            self.answer(200, "ok")
        else:
            self.answer(404, "not found")

    def do_POST(self) -> None:
        url = urlsplit(self.path)
        if url.path != "/convert":
            return self.answer(404, "not found")
        ext = (parse_qs(url.query).get("ext") or [""])[0].lower()
        if ext not in EXTENSIONS:
            return self.answer(415, "this type is not converted")
        length = self.headers.get("content-length", "")
        if not length.isdigit() or int(length) == 0:
            return self.answer(400, "send the file with its length")
        if int(length) > MAX_BYTES:
            return self.answer(413, "the file is too large")
        if not queue.acquire(blocking=False):
            return self.answer(503, "busy, try again")
        try:
            with tempfile.TemporaryDirectory(prefix="office-") as directory:
                source = os.path.join(directory, f"input.{ext}")
                left = int(length)
                with open(source, "wb") as target:
                    while left > 0:
                        chunk = self.rfile.read(min(left, 1 << 16))
                        if not chunk:
                            return self.answer(400, "the file ended early")
                        target.write(chunk)
                        left -= len(chunk)
                started = time.monotonic()
                with working:
                    made = convert(directory, source)
                log.info("%s of %s bytes: %s in %.1f s", ext, length, "converted" if made else "failed", time.monotonic() - started)
                if made is None:
                    return self.answer(422, "the file could not be converted")
                self.send_response(200)
                self.send_header("content-type", "application/pdf")
                self.send_header("content-length", str(os.path.getsize(made)))
                self.end_headers()
                with open(made, "rb") as pdf:
                    shutil.copyfileobj(pdf, self.wfile)
        finally:
            queue.release()


if __name__ == "__main__":
    log.info("listening on %s", PORT)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()

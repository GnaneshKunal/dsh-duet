"""
Local speech-to-text for Duet: NVIDIA Parakeet on Apple Silicon (MLX).

Loads the model once and answers on 127.0.0.1. POST /transcribe with a WAV
body returns {"text": ...}. GET /health returns {"ok": true} once the model is
loaded. Started by the Duet host with `uv run`; audio never leaves the machine.

Usage: parakeet_server.py PORT [MODEL]
"""

import json
import os
import sys
import tempfile
import time
import wave
from threading import Thread
from http.server import BaseHTTPRequestHandler, HTTPServer

from parakeet_mlx import from_pretrained

PORT = int(sys.argv[1])
MODEL = sys.argv[2] if len(sys.argv) > 2 else "mlx-community/parakeet-tdt-0.6b-v2"
MAX_BYTES = 16 * 1024 * 1024

# MLX ties its streams to the thread that loaded the model, so the server
# answers on this one thread, one request at a time.
model = from_pretrained(MODEL)


def warm_up():
    """The first transcription compiles kernels (about 2 s); do it before the first sentence."""
    fd, path = tempfile.mkstemp(suffix=".wav", prefix="duet-stt-warm-")
    try:
        with wave.open(os.fdopen(fd, "wb"), "wb") as f:
            f.setnchannels(1)
            f.setsampwidth(2)
            f.setframerate(16000)
            f.writeframes(b"\x00\x00" * 16000)
        model.transcribe(path)
    finally:
        os.unlink(path)


warm_up()


class Handler(BaseHTTPRequestHandler):
    def _send(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/health":
            self._send(200, {"ok": True, "model": MODEL})
        else:
            self._send(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/transcribe":
            return self._send(404, {"error": "not found"})
        length = int(self.headers.get("content-length") or 0)
        if length <= 44 or length > MAX_BYTES:
            return self._send(400, {"error": "a WAV body is required"})
        audio = self.rfile.read(length)
        fd, path = tempfile.mkstemp(suffix=".wav", prefix="duet-stt-")
        try:
            with os.fdopen(fd, "wb") as f:
                f.write(audio)
            started = time.time()
            result = model.transcribe(path)
            self._send(200, {"text": result.text.strip(), "ms": round((time.time() - started) * 1000)})
        except Exception as error:  # noqa: BLE001 - report any failure to the host
            self._send(500, {"error": str(error)[:300]})
        finally:
            os.unlink(path)

    def log_message(self, *_args):
        pass


def exit_with_parent():
    """Leave when the host that started us is gone, even if it could not say so."""
    parent = os.getppid()
    while True:
        time.sleep(2)
        if os.getppid() != parent:
            os._exit(0)


Thread(target=exit_with_parent, daemon=True).start()
HTTPServer(("127.0.0.1", PORT), Handler).serve_forever()

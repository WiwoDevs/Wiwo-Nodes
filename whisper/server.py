"""
Transcripción de notas de voz para wiwo.sac (pedido del usuario, diciembre 2026: «Whisper en el
VPS»; Whisper transcribe y DeepSeek sigue con todo lo demás).

Servicio interno, sin puerto publicado: solo la API de wiwo.sac lo llama por la red de Docker.
- GET  /health      → {"ok": true, "model": "..."} cuando el modelo está cargado.
- POST /transcribe  → cuerpo = bytes del audio (máx. 16 MB, máx. 10 minutos).
                      Respuesta {"text", "language", "seconds"}.
Con WHISPER_KEY definido exige `Authorization: Bearer <clave>`.

Nunca registra el texto ni el audio: solo duración, idioma y tiempo de proceso.
"""
import hmac
import json
import os
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from faster_whisper import WhisperModel

MODEL_NAME = os.environ.get("WHISPER_MODEL", "small")
MODEL_DIR = os.environ.get("WHISPER_MODEL_DIR", "/models")
LANGUAGE = os.environ.get("WHISPER_LANGUAGE", "es") or None
THREADS = int(os.environ.get("WHISPER_THREADS", "2"))
KEY = os.environ.get("WHISPER_KEY", "")
PORT = int(os.environ.get("WHISPER_PORT", "9000"))
MAX_BYTES = 16 * 1024 * 1024
MAX_SECONDS = 10 * 60

model = WhisperModel(MODEL_NAME, device="cpu", compute_type="int8", cpu_threads=THREADS, download_root=MODEL_DIR)
# Un audio a la vez: con pocos núcleos, dos en paralelo tardan más que en fila.
lock = threading.Lock()


def log(event, **detail):
    print(json.dumps({"event": event, **detail}), flush=True)


class Handler(BaseHTTPRequestHandler):
    server_version = "wiwo-sac-whisper"

    def log_message(self, *_args):  # sin registro de cada pedido
        return

    def send_json(self, status, body):
        data = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/health":
            self.send_json(200, {"ok": True, "model": MODEL_NAME})
        else:
            self.send_json(404, {"error": "not_found"})

    def do_POST(self):
        if self.path != "/transcribe":
            self.send_json(404, {"error": "not_found"})
            return
        if KEY:
            given = self.headers.get("Authorization", "")
            if not hmac.compare_digest(given.encode(), f"Bearer {KEY}".encode()):
                self.send_json(401, {"error": "unauthorized"})
                return
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BYTES:
            self.send_json(413, {"error": "size"})
            return
        audio = self.rfile.read(length)
        started = time.monotonic()
        with tempfile.NamedTemporaryFile(suffix=".audio") as handle:
            handle.write(audio)
            handle.flush()
            try:
                with lock:
                    segments, info = model.transcribe(
                        handle.name,
                        language=LANGUAGE,
                        vad_filter=True,
                        beam_size=5,
                    )
                    if info.duration > MAX_SECONDS:
                        self.send_json(413, {"error": "too_long"})
                        return
                    text = " ".join(segment.text.strip() for segment in segments).strip()
            except Exception as error:  # audio dañado o formato que no se puede leer
                log("transcribe_failed", reason=type(error).__name__)
                self.send_json(422, {"error": "unreadable"})
                return
        log("transcribed", seconds=round(info.duration, 1), language=info.language, took=round(time.monotonic() - started, 1))
        self.send_json(200, {"text": text, "language": info.language, "seconds": round(info.duration, 1)})


if __name__ == "__main__":
    log("whisper_ready", model=MODEL_NAME, threads=THREADS)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()

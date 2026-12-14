# Whisper (faster-whisper) para transcribir notas de voz. Ver whisper/server.py y
# docs/TRANSCRIPCION_VOZ.md. El modelo se descarga al construir la imagen, así que el contenedor
# funciona sin salida a internet.
FROM python:3.12-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64

ARG WHISPER_MODEL=small
ENV WHISPER_MODEL=${WHISPER_MODEL} \
    WHISPER_MODEL_DIR=/models \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HF_HUB_DISABLE_TELEMETRY=1 \
    HF_HOME=/models/.cache

WORKDIR /app
COPY requirements.txt .
# Versiones exactas (requirements.txt se generó con pip freeze sobre esta misma imagen base).
RUN pip install --no-cache-dir --no-deps -r requirements.txt

RUN useradd --system --uid 10001 whisper && mkdir -p /models && chown whisper /models
USER whisper
RUN python -c "import os; from faster_whisper import WhisperModel; WhisperModel(os.environ['WHISPER_MODEL'], device='cpu', compute_type='int8', download_root='/models')"
ENV HF_HUB_OFFLINE=1

COPY --chown=whisper server.py .
EXPOSE 9000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:9000/health', timeout=4).status == 200 else 1)"
CMD ["python", "server.py"]

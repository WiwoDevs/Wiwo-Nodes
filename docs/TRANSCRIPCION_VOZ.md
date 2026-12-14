# Transcripción de notas de voz (Whisper en el VPS)

Pedido del usuario (diciembre 2026): «Whisper en el VPS», con Whisper para la transcripción y
DeepSeek para todo lo demás. El audio de los clientes **nunca sale del servidor**.

## Qué hace

- Cada 30 s (`SAC_FLOW_TRANSCRIPTION_INTERVAL_SECONDS`) la API busca mensajes entrantes de los
  últimos 7 días con una nota de voz sin transcribir, los más nuevos primero, hasta 5 por vuelta y
  de a uno:
  - **WhatsApp** (WiWO Talk y número vinculado): el audio que la API ya guardó.
  - **Instagram y Facebook** (DM): el adjunto que trae Metricool, descargado solo desde las CDNs de
    Meta (`*.fbsbx.com`, `*.cdninstagram.com`, `*.fbcdn.net`), sin credenciales, hasta 16 MB. Si el
    adjunto es una foto o un video, se ignora.
- Se lo pasa al servicio `whisper` por la red interna de Docker y guarda el texto en
  `metricoolRef.voiceTranscript` (`status`, `text`, `language`, `seconds`, `at`). No cambia el texto
  original, el estado ni la versión del caso. El historial importado de WhatsApp y las planillas no
  se transcriben.
- En los chats y en el detalle del caso aparece **Transcripción de la nota de voz** bajo el audio, y
  en las listas el mensaje se lee como «Nota de voz: …».
- Las palabras gatillo (críticos), los temas (Reclamo, Sensible…), el Asistente IA, la
  recomendación de respuesta y la clasificación en sombra leen también lo transcrito. Si la
  clasificación en sombra ya había clasificado el audio vacío, lo vuelve a clasificar con el texto.
- La transcripción solo la hace Whisper; DeepSeek sigue escribiendo y clasificando, y recibe el
  texto transcrito enmascarado como cualquier otro mensaje.

## Servicio `whisper`

- Imagen propia (`whisper/Dockerfile`, `whisper/server.py`): Python 3.12 con faster-whisper 1.2.1,
  todas las dependencias fijadas en `whisper/requirements.txt` (PyAV queda en 18.1.1: la 19 rompe
  faster-whisper 1.2.1).
- Modelo `small` (multilingüe, buen español) en CPU, int8. Se descarga **al construir la imagen**,
  así que el contenedor funciona sin internet (`HF_HUB_OFFLINE=1`).
- Sin puerto publicado, sistema de archivos de solo lectura, usuario sin privilegios, un audio a la
  vez, tope de 16 MB y 10 minutos por audio.
- Nunca registra texto ni audio: solo `transcribed` (duración, idioma, tiempo de proceso) y
  `transcribe_failed` (tipo de error).
- Referencia medida en un portátil (Docker, 2 núcleos): 10 s de audio en ~12 s y ~0,9 GB de RAM.

## Variables

| Variable | Dónde | Valor por defecto |
| --- | --- | --- |
| `SAC_FLOW_TRANSCRIPTION_URL` | API | `http://whisper:9000` en producción; vacío = apagado (local) |
| `SAC_FLOW_TRANSCRIPTION_KEY` | API y `whisper` | vacío (opcional: `Bearer` entre ambos) |
| `SAC_FLOW_TRANSCRIPTION_INTERVAL_SECONDS` | API | 30 |
| `SAC_FLOW_WHISPER_MODEL` | build de `whisper` | `small` (`base` es más rápido y menos preciso; `medium` más preciso y lento) |
| `SAC_FLOW_WHISPER_THREADS` / `SAC_FLOW_WHISPER_CPUS` | `whisper` | 2 / 2 |
| `SAC_FLOW_WHISPER_MEMORY` | `whisper` | `1536m` |
| `SAC_FLOW_WHISPER_LANGUAGE` | `whisper` | `es` (vacío = detectar) |

## Operación

- **Levantarlo:** el despliegue normal construye la imagen. Si después de desplegar `whisper` no
  aparece en `docker compose ... ps`, levantarlo con
  `docker compose --env-file .env.production -f docker-compose.production.yml up -d --build whisper`.
  La primera construcción descarga el modelo (~0,5 GB).
- **Salud:** `docker compose ... ps` muestra `whisper` como `healthy`. En la API, las señales son
  `voice_transcribed` (conteo) y `voice_transcription_failed` (motivo: `whisper_unreachable`,
  `unreadable`, `too_long`, `whisper_<código>`).
- **Whisper caído:** la API no gasta intentos y reintenta en la vuelta siguiente. Un audio que no se
  puede leer se marca `failed` y no se reintenta; otros errores, hasta 3 intentos.
- **Apagarlo:** `SAC_FLOW_TRANSCRIPTION_URL=` (vacío) en el entorno de la API y detener `whisper`.
- **Servidor justo de memoria:** usar `SAC_FLOW_WHISPER_MODEL=base` y reconstruir.

FROM python:3.11-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates curl unzip \
    && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir vosk==0.3.45
# Both versioned Apache-2.0 models are installed at build time, never at runtime.
RUN mkdir /models && cd /models && \
    for model in vosk-model-small-en-in-0.4 vosk-model-small-hi-0.22; do \
      curl --fail --location --retry 3 --connect-timeout 15 --max-time 180 \
        "https://alphacephei.com/vosk/models/${model}.zip" -o /tmp/model.zip && \
      printf "MODEL_ARCHIVE %s " "$model" && sha256sum /tmp/model.zip && \
      unzip -q /tmp/model.zip && rm /tmp/model.zip || exit 1; \
    done
RUN groupadd --gid 10001 relaywa-voice && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin relaywa-voice
WORKDIR /app
COPY services/voice/recognizer.py /app/recognizer.py
USER 10001:10001
EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=3s --start-period=60s CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8090/health', timeout=2)"]
CMD ["python", "/app/recognizer.py"]

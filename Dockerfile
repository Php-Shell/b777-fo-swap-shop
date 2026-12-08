FROM node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    PUPPETEER_SKIP_DOWNLOAD=true \
    OCR_MODEL_ROOT=/models/ocr \
    PADDLEOCR_DET_MODEL_DIR=/models/ocr/det \
    PADDLEOCR_REC_MODEL_DIR=/models/ocr/rec \
    PADDLE_PDX_CACHE_HOME=/models/paddlex-cache \
    PADDLE_PDX_LOCAL_FONT_FILE_PATH=/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf \
    PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK=True \
    HOME=/models \
    PYTHON_BIN=/opt/venv/bin/python \
    NODE_ENV=production \
    DATA_DIR=/data

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
      python3 \
      python3-venv \
      python3-pip \
      build-essential \
      libgl1 \
      libglib2.0-0 \
      libgomp1 \
      libsm6 \
      libxext6 \
      chromium \
      ca-certificates \
      tini \
      gosu \
      fonts-liberation \
      fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY worker/requirements.txt /app/worker/requirements.txt
RUN python3 -m venv /opt/venv \
    && /opt/venv/bin/pip install --no-cache-dir --upgrade pip wheel \
    && /opt/venv/bin/pip install --no-cache-dir -r /app/worker/requirements.txt

COPY worker/download_models.py /app/worker/download_models.py
RUN mkdir -p /models/ocr /models/paddlex-cache /data \
    && HOME=/models PADDLE_PDX_CACHE_HOME=/models/paddlex-cache \
       PADDLE_PDX_LOCAL_FONT_FILE_PATH=/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf \
       /opt/venv/bin/python /app/worker/download_models.py

COPY . /app
RUN mkdir -p /data \
    && chown -R node:node /app /data /models \
    && chmod 0750 /data /models

COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod 0755 /usr/local/bin/entrypoint.sh

EXPOSE 3000
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/entrypoint.sh"]
CMD ["node", "src/server.js"]

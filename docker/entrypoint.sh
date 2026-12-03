#!/bin/sh
set -eu

MODEL_ROOT="${PADDLEOCR_HOME:-/models/.paddleocr}"

if [ "$(id -u)" = "0" ]; then
  DATA_DIR="${DATA_DIR:-/data}"
  WHATSAPP_SESSION_DIR="${WHATSAPP_SESSION_DIR:-$DATA_DIR/whatsapp-session}"
  mkdir -p "$DATA_DIR" "$WHATSAPP_SESSION_DIR"
  chown -R node:node "$DATA_DIR" 2>/dev/null || true
  chmod 700 "$DATA_DIR" "$WHATSAPP_SESSION_DIR" 2>/dev/null || true
  set -- gosu node "$@"
fi
if [ -z "${PADDLEOCR_DET_MODEL_DIR:-}" ]; then
  DET_DIR="$(find "$MODEL_ROOT" -type d -name '*det_infer' 2>/dev/null | head -n 1 || true)"
  if [ -n "$DET_DIR" ]; then export PADDLEOCR_DET_MODEL_DIR="$DET_DIR"; fi
fi
if [ -z "${PADDLEOCR_REC_MODEL_DIR:-}" ]; then
  REC_DIR="$(find "$MODEL_ROOT" -type d -name '*rec_infer' 2>/dev/null | head -n 1 || true)"
  if [ -n "$REC_DIR" ]; then export PADDLEOCR_REC_MODEL_DIR="$REC_DIR"; fi
fi
if [ -z "${PADDLEOCR_CLS_MODEL_DIR:-}" ]; then
  CLS_DIR="$(find "$MODEL_ROOT" -type d -name '*cls_infer' 2>/dev/null | head -n 1 || true)"
  if [ -n "$CLS_DIR" ]; then export PADDLEOCR_CLS_MODEL_DIR="$CLS_DIR"; fi
fi

exec "$@"

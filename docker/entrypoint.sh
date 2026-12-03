#!/bin/sh
set -eu

MODEL_ROOT="${PADDLEOCR_HOME:-/models/.paddleocr}"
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

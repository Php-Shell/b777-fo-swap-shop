#!/usr/bin/env python3
"""Prefetch pinned PaddleOCR models at image build time.

Models are the official PaddleOCR PP-OCRv4 mobile det/rec artifacts hosted on
Hugging Face. Inference is local CPU only; no OCR API is called at runtime.
"""
import hashlib
import os
import shutil
import sys
import tempfile
import time
from pathlib import Path

import requests

DET_REPO = "PaddlePaddle/PP-OCRv4_mobile_det"
DET_SHA = "3cc09f3a5b424e8e010abc7a4271aea12999c2f7"
REC_REPO = "PaddlePaddle/en_PP-OCRv4_mobile_rec"
REC_SHA = "f97b62fdc0eb71c689393a19a4b21baa1795c9ab"
FILES = {
    "config.json": {
        "det": "25b95390ab0264dc56cd61f88f61e110700eec419bf799e235230a50ff7591a9",
        "rec": "c1ebffdece1c8eb30515cc3df9bed55c8806fbc57e4231ec7be83f43c57a3660",
    },
    "inference.json": {
        "det": "05feef1acb00aa4cd7362b15f7f501fc4f99d7b1fa73c1c871e0c7b1504b0f5c",
        "rec": "7a2302e09f0d501458db082cbcf21cdcb3a8d6dc9a143f73b17e297505f922f9",
    },
    "inference.pdiparams": {
        "det": "54a85087b4d31fa3ea4e4aba100169a1ec3e3274cd3352b9068b3cfccbca7829",
        "rec": "75f64a1ffb70c56b7a25655963ca16f5bf3286202e3f52ac972bee05cdee2f56",
    },
    "inference.yml": {
        "det": "4f5bd0def48e20194d87d4c184a3ae3007a1299de7fed0ef763d3e7e873e77f6",
        "rec": "5f6b19b6b09b6b6f7924de6c25076d0b3528b6f641e64d4f12e6e6207ec33200",
    },
}
MODEL_ROOT = Path(os.environ.get("OCR_MODEL_ROOT", "/models/ocr"))


def file_digest(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def download_file(repo: str, sha: str, filename: str, destination: Path) -> None:
    url = f"https://huggingface.co/{repo}/resolve/{sha}/{filename}"
    destination.parent.mkdir(parents=True, exist_ok=True)
    with requests.get(url, stream=True, timeout=90) as response:
        response.raise_for_status()
        total = int(response.headers.get("content-length") or 0)
        written = 0
        with destination.open("wb") as handle:
            for chunk in response.iter_content(chunk_size=1024 * 256):
                if not chunk:
                    continue
                handle.write(chunk)
                written += len(chunk)
        if total and written != total:
            raise IOError(f"incomplete download: {written}/{total} bytes")


def fetch_model(repo: str, sha: str, target: Path, file_set: str) -> None:
    if all(
        (target / filename).is_file()
        and file_digest(target / filename) == expected
        for filename, hashes in FILES.items()
        for expected in [hashes[file_set]]
    ):
        print(f"Already present and verified: {target}", flush=True)
        return
    target.mkdir(parents=True, exist_ok=True)
    for filename, hashes in FILES.items():
        expected = hashes[file_set]
        if (target / filename).is_file() and file_digest(target / filename) == expected:
            continue
        last_error = None
        for attempt in range(1, 6):
            temp_path = None
            try:
                with tempfile.NamedTemporaryFile(dir=target, delete=False) as handle:
                    temp_path = Path(handle.name)
                download_file(repo, sha, filename, temp_path)
                if file_digest(temp_path) != expected:
                    raise IOError(f"checksum mismatch for {filename}")
                temp_path.replace(target / filename)
                last_error = None
                break
            except Exception as error:  # bounded network retries
                last_error = error
                print(
                    f"Download attempt {attempt}/5 failed for {repo}/{filename}: {error}",
                    flush=True,
                )
                time.sleep(min(20, attempt * 3))
            finally:
                if temp_path:
                    try:
                        temp_path.unlink(missing_ok=True)
                    except OSError:
                        pass
        if last_error:
            raise SystemExit(
                f"Could not prefetch pinned OCR file {repo}/{filename}: {last_error}"
            )


def main() -> None:
    MODEL_ROOT.mkdir(parents=True, exist_ok=True)
    fetch_model(DET_REPO, DET_SHA, MODEL_ROOT / "det", "det")
    fetch_model(REC_REPO, REC_SHA, MODEL_ROOT / "rec", "rec")
    os.environ.setdefault("PADDLE_PDX_CACHE_HOME", "/models/paddlex-cache")
    os.environ.setdefault("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True")
    os.environ.setdefault(
        "PADDLE_PDX_LOCAL_FONT_FILE_PATH",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    )
    if not Path(os.environ["PADDLE_PDX_LOCAL_FONT_FILE_PATH"]).is_file():
        print("Warning: local font file is missing; PaddleX may try to download one.", file=sys.stderr)
    from paddleocr import PaddleOCR

    PaddleOCR(
        text_detection_model_name="PP-OCRv4_mobile_det",
        text_detection_model_dir=str(MODEL_ROOT / "det"),
        text_recognition_model_name="en_PP-OCRv4_mobile_rec",
        text_recognition_model_dir=str(MODEL_ROOT / "rec"),
        use_doc_orientation_classify=False,
        use_doc_unwarping=False,
        use_textline_orientation=False,
        device="cpu",
    )
    print("PaddleOCR models prefetched and verified.", flush=True)


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""CPU OCR worker for CrewSouk.

PaddleOCR performs text detection/recognition. OpenCV performs orientation
normalisation, conservative perspective correction, contrast variants and
colour-mark detection. The worker emits OCR tokens only; all roster semantics
and publishing decisions live in the Node parser/review pipeline.
"""
import argparse
import glob
import json
import os
import sys
import time
import tempfile
from pathlib import Path

os.environ.setdefault("PADDLEOCR_HOME", "/models")
os.environ.setdefault("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True")
os.environ.setdefault("FLAGS_use_mkldnn", "1")

import cv2
import numpy as np
from PIL import Image, ImageOps

OCR_VERSION = "paddleocr-3.3.2+opencv-4.10.0+ppocrv4+flight-icons2+scribbles2+marks3"
MAX_SIDE = 2800
MIN_SIDE = 900
MAX_RETRY_REGIONS = 4

_ocr = None
_rec = None


def discover_model_dirs():
    model_root = os.environ.get("OCR_MODEL_ROOT", "/models/ocr")
    for env_name, fallback, pattern in (
        ("PADDLEOCR_DET_MODEL_DIR", os.path.join(model_root, "det"), "**/*det*"),
        ("PADDLEOCR_REC_MODEL_DIR", os.path.join(model_root, "rec"), "**/*rec*"),
    ):
        if os.environ.get(env_name) and os.path.isdir(os.environ[env_name]):
            continue
        if os.path.isdir(fallback):
            os.environ[env_name] = fallback
            continue
        matches = sorted(glob.glob(os.path.join(model_root, pattern), recursive=True))
        directories = [match for match in matches if os.path.isdir(match)]
        if directories:
            os.environ[env_name] = directories[0]


def ensure_paddlex_font():
    if os.environ.get("PADDLE_PDX_LOCAL_FONT_FILE_PATH"):
        return
    for candidate in (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf",
        "/System/Library/Fonts/Supplemental/Arial.ttf",
    ):
        if os.path.isfile(candidate):
            os.environ["PADDLE_PDX_LOCAL_FONT_FILE_PATH"] = candidate
            return


def get_ocr():
    global _ocr
    if _ocr is None:
        discover_model_dirs()
        ensure_paddlex_font()
        from paddleocr import PaddleOCR

        _ocr = PaddleOCR(
            text_detection_model_name=os.environ.get("PADDLEOCR_DET_MODEL_NAME", "PP-OCRv4_mobile_det"),
            text_detection_model_dir=os.environ.get("PADDLEOCR_DET_MODEL_DIR"),
            text_recognition_model_name=os.environ.get(
                "PADDLEOCR_REC_MODEL_NAME", "en_PP-OCRv4_mobile_rec"
            ),
            text_recognition_model_dir=os.environ.get("PADDLEOCR_REC_MODEL_DIR"),
            use_doc_orientation_classify=False,
            use_doc_unwarping=False,
            use_textline_orientation=False,
            device="cpu",
        )
    return _ocr


def get_rec():
    global _rec
    if _rec is None:
        discover_model_dirs()
        ensure_paddlex_font()
        from paddleocr import TextRecognition

        _rec = TextRecognition(
            model_name=os.environ.get("PADDLEOCR_REC_MODEL_NAME", "en_PP-OCRv4_mobile_rec"),
            model_dir=os.environ.get("PADDLEOCR_REC_MODEL_DIR"),
            device="cpu",
        )
    return _rec


def load_image(path):
    with Image.open(path) as opened:
        oriented = ImageOps.exif_transpose(opened).convert("RGB")
    rgb = np.array(oriented)
    bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
    height, width = bgr.shape[:2]
    if max(height, width) > MAX_SIDE:
        scale = MAX_SIDE / max(height, width)
        bgr = cv2.resize(bgr, (int(width * scale), int(height * scale)), interpolation=cv2.INTER_AREA)
    elif min(height, width) < MIN_SIDE and min(height, width) > 120:
        scale = min(2.0, MIN_SIDE / min(height, width))
        bgr = cv2.resize(bgr, (int(width * scale), int(height * scale)), interpolation=cv2.INTER_CUBIC)
    return bgr


def order_quad(points):
    points = np.array(points, dtype="float32")
    ordered = np.zeros((4, 2), dtype="float32")
    sums = points.sum(axis=1)
    diffs = np.diff(points, axis=1).reshape(-1)
    ordered[0] = points[np.argmin(sums)]
    ordered[2] = points[np.argmax(sums)]
    ordered[1] = points[np.argmin(diffs)]
    ordered[3] = points[np.argmax(diffs)]
    return ordered


def perspective_candidate(bgr):
    height, width = bgr.shape[:2]
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    blurred = cv2.GaussianBlur(gray, (5, 5), 0)
    edges = cv2.Canny(blurred, 50, 150)
    contours, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return None
    image_area = width * height
    for contour in sorted(contours, key=cv2.contourArea, reverse=True)[:8]:
        area = cv2.contourArea(contour)
        if area < image_area * 0.35:
            continue
        perimeter = cv2.arcLength(contour, True)
        approx = cv2.approxPolyDP(contour, 0.025 * perimeter, True)
        if len(approx) != 4 or not cv2.isContourConvex(approx):
            continue
        quad = order_quad(approx.reshape(4, 2))
        top = np.linalg.norm(quad[1] - quad[0])
        bottom = np.linalg.norm(quad[2] - quad[3])
        left = np.linalg.norm(quad[3] - quad[0])
        right = np.linalg.norm(quad[2] - quad[1])
        target_width = int(max(top, bottom))
        target_height = int(max(left, right))
        if target_width < 350 or target_height < 350:
            continue
        aspect = target_width / max(1, target_height)
        if aspect < 0.28 or aspect > 3.2:
            continue
        destination = np.array(
            [[0, 0], [target_width - 1, 0], [target_width - 1, target_height - 1], [0, target_height - 1]],
            dtype="float32",
        )
        matrix = cv2.getPerspectiveTransform(quad, destination)
        warped = cv2.warpPerspective(bgr, matrix, (target_width, target_height))
        if max(warped.shape[:2]) > MAX_SIDE:
            scale = MAX_SIDE / max(warped.shape[:2])
            warped = cv2.resize(
                warped,
                (int(warped.shape[1] * scale), int(warped.shape[0] * scale)),
                interpolation=cv2.INTER_AREA,
            )
        return warped
    return None


def contrast_variant(bgr, invert=False):
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    enhanced = clahe.apply(gray)
    if invert:
        enhanced = cv2.bitwise_not(enhanced)
    return cv2.cvtColor(enhanced, cv2.COLOR_GRAY2BGR)


def parse_paddle_result(result):
    tokens = []
    if not result:
        return tokens
    pages = [result] if isinstance(result, dict) else result
    for page in pages:
        if not isinstance(page, dict):
            continue
        texts = page.get("rec_texts") or []
        scores = page.get("rec_scores") or []
        boxes = page.get("rec_boxes")
        if boxes is None:
            boxes = page.get("rec_polys") or []
        for index, text_value in enumerate(texts):
            text = " ".join(str(text_value).split())
            if not text:
                continue
            try:
                confidence = float(scores[index])
            except (IndexError, TypeError, ValueError):
                confidence = 0.0
            try:
                box_value = boxes[index]
            except (IndexError, TypeError):
                continue
            if box_value is None:
                continue
            array = np.asarray(box_value, dtype="float32").reshape(-1, 2)
            if array.shape[0] == 0:
                continue
            if array.shape[0] == 2:
                x1, y1 = float(array[0][0]), float(array[0][1])
                x2, y2 = float(array[1][0]), float(array[1][1])
            else:
                xs = array[:, 0]
                ys = array[:, 1]
                x1, x2 = float(xs.min()), float(xs.max())
                y1, y2 = float(ys.min()), float(ys.max())
            if x2 <= x1 or y2 <= y1:
                continue
            tokens.append(
                {
                    "text": text,
                    "confidence": round(max(0.0, min(1.0, confidence)), 4),
                    "box": {
                        "x": round(x1, 2),
                        "y": round(y1, 2),
                        "width": round(x2 - x1, 2),
                        "height": round(y2 - y1, 2),
                    },
                }
            )
    tokens.sort(key=lambda token: (token["box"]["y"], token["box"]["x"]))
    return tokens


def run_ocr(image):
    result = get_ocr().predict(input=image)
    return parse_paddle_result(result)


def score_tokens(tokens):
    if not tokens:
        return 0.0
    confidence = sum(token["confidence"] for token in tokens) / len(tokens)
    chars = sum(len(token["text"]) for token in tokens)
    coverage = min(1.0, chars / 260.0)
    return round(confidence * (0.65 + 0.35 * coverage) + min(0.15, len(tokens) / 80.0), 4)


def retry_poor_regions(ocr, image, tokens):
    candidates = [
        token
        for token in tokens
        if token["confidence"] < 0.55 or (len(token["text"]) <= 2 and token["confidence"] < 0.72)
    ][:MAX_RETRY_REGIONS]
    if not candidates:
        return tokens
    recognizer = get_rec()
    height, width = image.shape[:2]
    for token in candidates:
        box = token["box"]
        padding = max(8, int(box["height"] * 0.35))
        x1 = max(0, int(box["x"]) - padding)
        y1 = max(0, int(box["y"]) - padding)
        x2 = min(width, int(box["x"] + box["width"]) + padding)
        y2 = min(height, int(box["y"] + box["height"]) + padding)
        if x2 - x1 < 8 or y2 - y1 < 8:
            continue
        crop = image[y1:y2, x1:x2]
        scale = 2.0 if crop.shape[0] < 100 else 1.5
        if scale != 1.0:
            crop = cv2.resize(
                crop,
                (int(crop.shape[1] * scale), int(crop.shape[0] * scale)),
                interpolation=cv2.INTER_CUBIC,
            )
        try:
            result = recognizer.predict(input=crop)
        except Exception:
            continue
        text, confidence = best_recognition(result)
        if text and confidence > token["confidence"] + 0.08 and len(text) >= len(token["text"]) - 1:
            token["text"] = " ".join(text.split())
            token["confidence"] = round(max(0.0, min(1.0, confidence)), 4)
    return tokens


def best_recognition(result):
    best_text = ""
    best_score = 0.0
    if not result:
        return best_text, best_score
    pages = [result] if isinstance(result, dict) else result
    for page in pages:
        if not isinstance(page, dict):
            continue
        text = page.get("rec_text") or ""
        try:
            score = float(page.get("rec_score") or 0.0)
        except (TypeError, ValueError):
            score = 0.0
        if text.strip() and score > best_score:
            best_text = text
            best_score = score
    return best_text, best_score


def detect_color_marks(bgr):
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
    saturation = hsv[:, :, 1]
    value = hsv[:, :, 2]
    mask = ((saturation > 105) & (value > 55)).astype(np.uint8) * 255
    kernel = np.ones((3, 3), np.uint8)
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, kernel)
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, kernel)
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    height, width = bgr.shape[:2]
    marks = []
    for contour in contours:
        area = cv2.contourArea(contour)
        if area < 28 or area > max(600, width * height * 0.015):
            continue
        x, y, w, h = cv2.boundingRect(contour)
        if h < 5 or w < 5:
            continue
        aspect = w / h
        if aspect < 0.25 or aspect > 5.0:
            continue
        fill = area / max(1, w * h)
        if fill < 0.25:
            continue
        patch = hsv[y : y + h, x : x + w]
        if patch.size == 0:
            continue
        mean_h = int(np.median(patch[:, :, 0]))
        mean_s = int(np.median(patch[:, :, 1]))
        mean_v = int(np.median(patch[:, :, 2]))
        if mean_s < 80 or mean_v < 50:
            continue
        b, g, r = cv2.cvtColor(np.uint8([[[mean_h, mean_s, mean_v]]]), cv2.COLOR_HSV2BGR)[0][0]
        marks.append(
            {
                "box": {"x": float(x), "y": float(y), "width": float(w), "height": float(h)},
                "color": "#%02x%02x%02x" % (int(r), int(g), int(b)),
                "area": round(area, 1),
            }
        )
    marks.sort(key=lambda mark: (mark["box"]["y"], mark["box"]["x"]))
    return marks[:80]


def detect_scribbles(bgr):
    """Detect large hand-drawn ink marks people use to redact roster segments.

    This is deliberately colour-agnostic. Roster bars and status icons are
    regular solid shapes; a scribble is a large irregular stroke. Very vivid
    ink is detected by saturation, and dark ink is detected separately while
    ignoring the page background that touches the image border.
    """
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
    height, width = bgr.shape[:2]
    image_area = max(1, height * width)
    hue = hsv[:, :, 0]
    saturation = hsv[:, :, 1]
    value = hsv[:, :, 2]
    masks = [
        # Any vivid marker/pen colour, including red, blue, green, etc.
        ((saturation > 200) & (value > 40), False),
        # Black ink, but skip the large page background touching the border.
        ((value < 55), True),
    ]
    kernel = np.ones((5, 5), np.uint8)
    scribbles = []
    for pixels, exclude_border in masks:
        mask = pixels.astype(np.uint8) * 255
        mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, kernel, iterations=2)
        contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for contour in contours:
            area = cv2.contourArea(contour)
            if area < image_area * 0.01:
                continue
            x, y, w, h = cv2.boundingRect(contour)
            if w < width * 0.25 and h < height * 0.15:
                continue
            fill = area / max(1, w * h)
            # Solid rectangles are roster bars, not scribbles; thin outlines
            # are deliberate circles/highlights, not redactions.
            if fill < 0.2 or fill > 0.85:
                continue
            if exclude_border and (
                x <= 1 or y <= 1 or x + w >= width - 1 or y + h >= height - 1
            ):
                continue
            scribbles.append(
                {
                    "box": {
                        "x": float(x),
                        "y": float(y),
                        "width": float(w),
                        "height": float(h),
                    },
                    "area": round(area, 1),
                    "fill": round(fill, 3),
                }
            )
    scribbles.sort(key=lambda item: (item["box"]["y"], item["box"]["x"]))
    unique = []
    for scribble in scribbles:
        box = scribble["box"]
        if any(
            abs(box["x"] - other["box"]["x"]) < 12
            and abs(box["y"] - other["box"]["y"]) < 12
            and abs(box["width"] - other["box"]["width"]) < 12
            for other in unique
        ):
            continue
        unique.append(scribble)
    return unique[:10]


_flight_icon_template = None


def flight_icon_template():
    global _flight_icon_template
    if _flight_icon_template is not None:
        return _flight_icon_template
    template_path = Path(__file__).resolve().parent.parent / "img/icon-legend/layover.png"
    if not template_path.is_file():
        _flight_icon_template = False
        return None
    template = cv2.imread(str(template_path))
    if template is None:
        _flight_icon_template = False
        return None
    hsv = cv2.cvtColor(template, cv2.COLOR_BGR2HSV)
    mask = ((hsv[:, :, 1] < 45) & (hsv[:, :, 2] > 205)).astype(np.uint8) * 255
    _flight_icon_template = mask
    return _flight_icon_template


def classify_flight_icon(bgr, x, y, w, h):
    pad = max(6, int(max(w, h) * 0.22))
    x0 = max(0, x - pad)
    y0 = max(0, y - pad)
    x1 = min(bgr.shape[1], x + w + pad)
    y1 = min(bgr.shape[0], y + h + pad)
    crop = bgr[y0:y1, x0:x1]
    if crop.size == 0:
        return None
    hsv = cv2.cvtColor(crop, cv2.COLOR_BGR2HSV)
    saturation = hsv[:, :, 1]
    value = hsv[:, :, 2]
    border = np.concatenate(
        [
            hsv[0, :, :].reshape(-1, 3),
            hsv[-1, :, :].reshape(-1, 3),
            hsv[:, 0, :].reshape(-1, 3),
            hsv[:, -1, :].reshape(-1, 3),
        ]
    )
    bg = np.median(border, axis=0)
    bg_s = float(bg[1])
    bg_v = float(bg[2])
    if bg_s < 55 or bg_v < 55:
        return None
    white = ((saturation < 45) & (value > 205)).astype(np.uint8)
    ghost = (
        (value > bg_v + 4)
        & (value < 248)
        & (saturation < bg_s * 0.82)
        & (saturation > 8)
    ).astype(np.uint8)
    white_pixels = int(white.sum())
    if white_pixels < 80:
        return None
    coords = np.argwhere(white > 0)
    if coords.size == 0:
        return None
    white_cy, white_cx = coords.mean(axis=0)
    ghost_mask = cv2.morphologyEx(
        ghost * 255, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8), iterations=1
    )
    count, _labels, stats, centroids = cv2.connectedComponentsWithStats(ghost_mask, 8)
    largest_area = 0
    largest_dist = 0.0
    for index in range(1, count):
        area = int(stats[index, cv2.CC_STAT_AREA])
        if area > largest_area:
            largest_area = area
            largest_dist = float(
                (
                    (centroids[index][0] - white_cx) ** 2
                    + (centroids[index][1] - white_cy) ** 2
                )
                ** 0.5
            )
    icon_size = max(crop.shape[0], crop.shape[1])
    is_turnaround = (
        largest_area / max(1, white_pixels) >= 0.12
        and largest_dist >= max(9.0, 0.28 * icon_size)
    )
    ghost_ratio = float(ghost.sum()) / max(1, white_pixels)
    return ("turnaround" if is_turnaround else "layover"), round(ghost_ratio, 3)


def detect_flight_icons(bgr):
    template = flight_icon_template()
    if template is None:
        return []
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
    white_mask = ((hsv[:, :, 1] < 45) & (hsv[:, :, 2] > 205)).astype(np.uint8) * 255
    matches = []
    for scale in np.arange(0.55, 1.31, 0.05):
        resized = cv2.resize(template, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        if resized.shape[0] < 12 or resized.shape[1] < 12:
            continue
        if resized.shape[0] >= bgr.shape[0] or resized.shape[1] >= bgr.shape[1]:
            continue
        response = cv2.matchTemplate(white_mask, resized, cv2.TM_CCOEFF_NORMED)
        ys, xs = np.where(response >= 0.86)
        for y, x in zip(ys, xs):
            matches.append(
                (
                    float(response[y, x]),
                    int(x),
                    int(y),
                    int(resized.shape[1]),
                    int(resized.shape[0]),
                )
            )
    matches.sort(reverse=True)
    kept = []
    for score, x, y, w, h in matches:
        if any(
            abs(x - other[1]) < max(10, w * 0.45)
            and abs(y - other[2]) < max(10, h * 0.45)
            for other in kept
        ):
            continue
        classified = classify_flight_icon(bgr, x, y, w, h)
        if not classified:
            continue
        icon_type, ghost_ratio = classified
        kept.append((score, x, y, w, h))
        kept[-1] = (score, x, y, w, h, icon_type, ghost_ratio)
        if len(kept) >= 60:
            break
    return [
        {
            "type": item[5],
            "box": {
                "x": float(item[1]),
                "y": float(item[2]),
                "width": float(item[3]),
                "height": float(item[4]),
            },
            "score": round(float(item[0]), 3),
            "ghost_ratio": item[6],
        }
        for item in kept
    ]


def write_preview(bgr, path):
    if not path:
        return
    image = bgr
    temp = f"{path}.tmp-{os.getpid()}.jpg"
    ok, encoded = cv2.imencode(".jpg", image, [int(cv2.IMWRITE_JPEG_QUALITY), 88])
    if not ok:
        raise RuntimeError("preview encoding failed")
    with open(temp, "wb") as handle:
        handle.write(encoded.tobytes())
    os.chmod(temp, 0o600)
    os.replace(temp, path)


def choose_variant(base):
    """Run at most three whole-image OCR passes and keep the best scoring."""
    started = time.process_time()
    warnings = []
    gray = cv2.cvtColor(base, cv2.COLOR_BGR2GRAY)
    mean_value = float(gray.mean())
    attempts = []

    tokens = run_ocr(base)
    attempts.append(
        {
            "name": "original",
            "tokens": tokens,
            "score": score_tokens(tokens),
            "color": base,
        }
    )

    best = max(attempts, key=lambda attempt: attempt["score"])
    if best["score"] < 0.56 or len(best["tokens"]) < 6:
        if mean_value < 118:
            inverted = contrast_variant(base, invert=True)
            inverted_tokens = run_ocr(inverted)
            attempts.append(
                {
                    "name": "inverted",
                    "tokens": inverted_tokens,
                    "score": score_tokens(inverted_tokens),
                    "color": base,
                }
            )
        else:
            contrast = contrast_variant(base, invert=False)
            contrast_tokens = run_ocr(contrast)
            attempts.append(
                {
                    "name": "contrast",
                    "tokens": contrast_tokens,
                    "score": score_tokens(contrast_tokens),
                    "color": base,
                }
            )
        best = max(attempts, key=lambda attempt: attempt["score"])
        if best["score"] < 0.58:
            warped = perspective_candidate(base)
            if warped is not None:
                warped_tokens = run_ocr(warped)
                attempts.append(
                    {
                        "name": "deskewed",
                        "tokens": warped_tokens,
                        "score": score_tokens(warped_tokens),
                        "color": warped,
                    }
                )
                best = max(attempts, key=lambda attempt: attempt["score"])
                warnings.append("Perspective correction was attempted and evaluated.")
            else:
                warnings.append("Perspective correction was not reliable; original geometry kept.")
    else:
        warnings.append("High-confidence first pass; dark/contrast retries avoided.")

    if best["score"] < 0.42:
        warnings.append("Low OCR quality; review is required.")
    best["attempts"] = [{"name": attempt["name"], "score": attempt["score"]} for attempt in attempts]
    best["cpu_seconds"] = round(time.process_time() - started, 4)
    return best, warnings


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--image", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--preview-out", default="")
    args = parser.parse_args()
    started = time.process_time()
    try:
        base = load_image(Path(args.image))
        selected, warnings = choose_variant(base)
        ocr = get_ocr()
        tokens = retry_poor_regions(ocr, selected["color"], selected["tokens"])
        color_source = selected["color"]
        height, width = color_source.shape[:2]
        marks = detect_color_marks(color_source)
        scribbles = detect_scribbles(color_source)
        flight_icons = detect_flight_icons(color_source)
        write_preview(color_source, args.preview_out)
        result = {
            "ocr_version": OCR_VERSION,
            "width": int(width),
            "height": int(height),
            "variant": selected["name"],
            "deskewed": selected["name"] == "deskewed",
            "tokens": tokens,
            "color_marks": marks,
            "scribbles": scribbles,
            "flight_icons": flight_icons,
            "attempts": selected["attempts"],
            "warnings": warnings,
            "cpu_seconds": round(time.process_time() - started, 4),
        }
        with tempfile.NamedTemporaryFile("w", delete=False, dir=str(Path(args.out).parent), encoding="utf-8") as handle:
            json.dump(result, handle, ensure_ascii=False)
            temp_name = handle.name
        os.chmod(temp_name, 0o600)
        os.replace(temp_name, args.out)
        print(json.dumps({"ok": True, "cpu_seconds": result["cpu_seconds"]}))
        return 0
    except Exception as error:  # keep raw image text out of logs
        payload = {
            "error": "ocr_failed",
            "message": f"{type(error).__name__}: {str(error)[:240]}",
        }
        try:
            with open(args.out, "w", encoding="utf-8") as handle:
                json.dump(payload, handle)
            os.chmod(args.out, 0o600)
        except Exception:
            pass
        print(json.dumps(payload), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())

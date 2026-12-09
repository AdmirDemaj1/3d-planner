"""Loading and cleaning a floor plan image: PDF to image, greyscale, deskew, crop."""

from __future__ import annotations

import math
from dataclasses import dataclass

import cv2
import numpy as np
import pypdfium2 as pdfium
from numpy.typing import NDArray

Gray = NDArray[np.uint8]


def u8(array: object) -> Gray:
    """OpenCV's stubs type results loosely; every image here is 8-bit greyscale."""
    return np.asarray(array, dtype=np.uint8)


# Long edge the pipeline works at. Big enough for 1 px ≈ 1 cm on a 20 m plan.
WORK_EDGE = 2400
MIN_EDGE = 300


class PlanImageError(ValueError):
    """The upload is not a readable image or PDF (shown to the user as a clear message)."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


def load_gray(data: bytes) -> Gray:
    """Decodes a PNG, JPEG or PDF (first page) into a greyscale image."""
    if data[:5] == b"%PDF-":
        return _render_pdf(data)
    arr = np.frombuffer(data, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_GRAYSCALE)
    if img is None:
        raise PlanImageError("UNREADABLE_IMAGE", "The file could not be read as an image.")
    return np.asarray(img, dtype=np.uint8)


def _render_pdf(data: bytes) -> Gray:
    try:
        pdf = pdfium.PdfDocument(data)
    except pdfium.PdfiumError as error:
        raise PlanImageError("UNREADABLE_PDF", "The PDF could not be opened.") from error
    try:
        if len(pdf) == 0:
            raise PlanImageError("EMPTY_PDF", "The PDF has no pages.")
        page = pdf[0]
        width, height = page.get_size()
        scale = WORK_EDGE / max(width, height, 1)
        bitmap = page.render(scale=scale, grayscale=True)
        arr = np.asarray(bitmap.to_numpy())
        if arr.ndim == 3:
            arr = cv2.cvtColor(arr, cv2.COLOR_BGR2GRAY) if arr.shape[2] >= 3 else arr[:, :, 0]
        return np.ascontiguousarray(arr, dtype=np.uint8)
    finally:
        pdf.close()


def fit_size(gray: Gray, edge: int = WORK_EDGE) -> Gray:
    """Scales so the long edge is at most `edge` (small scans are upscaled to a usable size)."""
    h, w = gray.shape
    long_edge = max(h, w)
    if min(h, w) < 32:
        raise PlanImageError("IMAGE_TOO_SMALL", "The image is too small to be a floor plan.")
    target = edge if long_edge > edge else max(long_edge, min(edge, MIN_EDGE * 4))
    if target == long_edge:
        return gray
    s = target / long_edge
    interp = cv2.INTER_AREA if s < 1 else cv2.INTER_CUBIC
    return np.asarray(cv2.resize(gray, (round(w * s), round(h * s)), interpolation=interp))


def binarize(gray: Gray) -> Gray:
    """Ink = 255, paper = 0.

    The threshold sits a quarter of the way from the paper level towards the ink level, so thin
    grey (anti-aliased) lines such as door arcs and window symbols count as ink. Otsu alone puts
    the threshold between paper and the solid black walls and loses them.
    """
    blur = cv2.GaussianBlur(gray, (3, 3), 0)
    paper = float(np.percentile(blur, 60))
    ink = float(np.percentile(blur, 0.5))
    if paper - ink < 40:  # almost no contrast: fall back to Otsu
        _, binary = cv2.threshold(blur, 0, 255, cv2.THRESH_BINARY_INV | cv2.THRESH_OTSU)
        return np.asarray(binary, dtype=np.uint8)
    threshold = paper - max(25.0, 0.25 * (paper - ink))
    _, binary = cv2.threshold(blur, threshold, 255, cv2.THRESH_BINARY_INV)
    return np.asarray(binary, dtype=np.uint8)


def estimate_skew(binary: Gray) -> float:
    """Dominant line angle in degrees (−10..10) from long straight strokes; 0 if unclear."""
    h, w = binary.shape
    min_len = max(40, round(min(h, w) * 0.08))
    lines = cv2.HoughLinesP(
        binary, 1, math.pi / 720, threshold=80, minLineLength=min_len, maxLineGap=4
    )
    if lines is None:
        return 0.0
    angles: list[float] = []
    weights: list[float] = []
    for x1, y1, x2, y2 in np.asarray(lines).reshape(-1, 4):
        angle = math.degrees(math.atan2(float(y2 - y1), float(x2 - x1)))
        # Fold onto −45..45 so horizontal and vertical walls agree.
        folded = ((angle + 45) % 90) - 45
        if abs(folded) <= 10:
            angles.append(folded)
            weights.append(math.hypot(float(x2 - x1), float(y2 - y1)))
    if not angles:
        return 0.0
    order = np.argsort(angles)
    cum = np.cumsum(np.asarray(weights)[order])
    median = float(np.asarray(angles)[order][int(np.searchsorted(cum, cum[-1] / 2))])
    return median if abs(median) >= 0.15 else 0.0


def rotation_matrix(shape: tuple[int, ...], degrees: float) -> tuple[NDArray[np.float64], int, int]:
    """Affine matrix rotating around the centre, plus the grown canvas size."""
    h, w = shape[:2]
    m = np.asarray(cv2.getRotationMatrix2D((w / 2, h / 2), degrees, 1.0), dtype=np.float64)
    cos, sin = abs(m[0, 0]), abs(m[0, 1])
    nw, nh = int(h * sin + w * cos), int(h * cos + w * sin)
    m[0, 2] += nw / 2 - w / 2
    m[1, 2] += nh / 2 - h / 2
    return m, nw, nh


def rotate(gray: Gray, degrees: float) -> Gray:
    """Rotates around the centre, growing the canvas so nothing is cut; fills with paper."""
    if degrees == 0:
        return gray
    m, nw, nh = rotation_matrix(gray.shape, degrees)
    out = cv2.warpAffine(
        gray, m, (nw, nh), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=255
    )
    return np.asarray(out, dtype=np.uint8)


def crop_box(binary: Gray, margin: int = 24) -> tuple[int, int, int, int]:
    """Content bounds plus a small border so walls at the edge stay whole."""
    ys, xs = np.nonzero(binary)
    if len(xs) == 0:
        raise PlanImageError("BLANK_IMAGE", "The image looks blank.")
    h, w = binary.shape
    x0, x1 = max(int(xs.min()) - margin, 0), min(int(xs.max()) + margin + 1, w)
    y0, y1 = max(int(ys.min()) - margin, 0), min(int(ys.max()) + margin + 1, h)
    return x0, y0, x1, y1


@dataclass
class Prepared:
    gray: Gray
    binary: Gray
    skew: float
    # 2×3 affine matrix: pixel of the uploaded image → pixel of the processed image.
    transform: NDArray[np.float64]


def prepare(data: bytes) -> Prepared:
    """Decode → working size → deskew → crop."""
    original = load_gray(data)
    gray = fit_size(original)
    s = gray.shape[1] / original.shape[1]
    transform = np.array([[s, 0, 0], [0, s, 0]], dtype=np.float64)
    skew = estimate_skew(binarize(gray))
    if skew:
        # Positive Hough angles are clockwise in image coordinates; rotate them back.
        m, _, _ = rotation_matrix(gray.shape, skew)
        transform = m @ np.vstack([transform, [0, 0, 1]])
        gray = rotate(gray, skew)
    binary = binarize(gray)
    x0, y0, x1, y1 = crop_box(binary)
    transform[0, 2] -= x0
    transform[1, 2] -= y0
    return Prepared(
        np.ascontiguousarray(gray[y0:y1, x0:x1]),
        np.ascontiguousarray(binary[y0:y1, x0:x1]),
        skew,
        transform,
    )


def to_png(gray: Gray) -> bytes:
    ok, buf = cv2.imencode(".png", gray, [cv2.IMWRITE_PNG_COMPRESSION, 6])
    if not ok:
        raise PlanImageError("ENCODE_FAILED", "Could not encode the processed image.")
    return bytes(buf)

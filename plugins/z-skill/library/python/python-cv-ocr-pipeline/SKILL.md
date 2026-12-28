---
id: python-cv-ocr-pipeline
name: Python OpenCV & OCR Pipeline Hygiene
description: Build deterministic image preprocessing and OCR pipelines handling BGR/RGB color order, DPI scaling, memory caps, and confidence checks.
domain: python
facet: stack
scope: universal
roles: [backend, bugfix, performance]
extensions: [.py]
keywords: [opencv, cv2, ocr, tesseract, paddleocr, bgr, rgb, dpi, image preprocessing, deskew, threshold, numpy]
composes_with: [python-ml-inference-gpu-memory, python-uv-typing-hygiene]
overlaps_with: []
conflicts_with: []
priority: 78
card: |
  - MUST: Convert OpenCV `BGR` explicitly to `RGB`/`GRAY` before passing frames to PIL, Matplotlib, or ML/OCR models; check `img is None` after `cv2.imread`.
  - MUST: Validate frame dimensions/dtypes, normalize DPI/aspect ratio deterministically, and gate downstream parsing on OCR confidence scores.
  - DO NOT: Load unbounded video/image batches into memory at once or assume UTF-8 filenames work with raw `cv2.imread` on Windows (`imdecode` instead).
  - VERIFY: Test preprocessing on low-contrast, rotated, empty, and Unicode-filename samples.
---

# Python OpenCV & OCR Pipeline Hygiene

## Gotchas
- On Windows, `cv2.imdecode(np.fromfile(path, dtype=np.uint8), ...)` safely reads non-ASCII Unicode paths.
- Preserve uint8 vs float32 ranges (`[0..255]` vs `[0..1]`) across preprocessing stages.
- Release `cv2.VideoCapture` handles inside `try/finally` blocks.

## When NOT to Use
- Pure text parsing or non-vision backend APIs.

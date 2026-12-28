---
id: color-science-lut-raw-pipeline
name: Color Science, 3D LUT & RAW Pipeline Discipline
description: Preserve color accuracy across linear/sRGB transfer functions, white balance, HDR tone mapping, and 3D LUT interpolation.
domain: embedded-media
facet: stack
scope: universal
roles: [backend, bugfix, performance]
extensions: [.cpp, .c, .h, .py, .rs, .hlsl, .glsl, .wgsl, .kt]
keywords: [color, lut, 3d lut, srgb, linear, gamma, aces, tone mapping, raw, demosaic, white balance, tetrahedral, icc, hdr]
composes_with: [android-camera2-raw-pipeline, gpu-rhi-shader-resource-safety, ffmpeg-video-pipeline-hygiene]
overlaps_with: []
conflicts_with: []
priority: 78
card: |
  - MUST: Perform exposure, white balance, matrix transforms, and blending in scene-linear float space; apply gamma/sRGB/PQ OETF only at the display output boundary.
  - MUST: Clamp/validate LUT domain coordinates (`[0..1]`), preserve exact matrix multiplication order, and prefer tetrahedral over trilinear interpolation when grading accuracy matters.
  - DO NOT: Blend or multiply encoded sRGB pixels linearly, or silently truncate intermediate HDR values above `1.0` before tone mapping.
  - VERIFY: Assert neutral gray neutrality, black/white endpoints, and round-trip color delta (`DeltaE`) on synthetic ramp tests.
---

# Color Science, 3D LUT & RAW Pipeline Discipline

## Gotchas
- Track color primaries (`Rec.709` vs `Display-P3` vs `Rec.2020`) and transfer function explicitly in every pipeline stage struct.
- Parse `.cube` LUT `DOMAIN_MIN`/`DOMAIN_MAX` and axis ordering (R fastest in Adobe `.cube`) carefully.
- Guard divisions against zero luminance when converting chromaticity or EV stops.

## When NOT to Use
- Simple CSS theming tokens without color-managed image/video processing.

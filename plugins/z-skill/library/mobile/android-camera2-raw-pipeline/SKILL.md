---
id: android-camera2-raw-pipeline
name: Android Camera2 & RAW/DNG Buffer Safety
description: Manage CameraDevice, CameraCaptureSession, ImageReader, and RAW/DNG buffers safely without native memory leaks or orientation bugs.
domain: mobile
facet: stack
scope: universal
roles: [backend, bugfix, performance]
extensions: [.kt, .java, .cpp, .h]
keywords: [camera2, raw, dng, imagereader, cameradevice, capture session, android camera, buffer leak, orientation, exif]
composes_with: [android-kotlin-coroutines-lifecycle, color-science-lut-raw-pipeline]
overlaps_with: []
conflicts_with: []
priority: 80
card: |
  - MUST: Run Camera2 callbacks on a dedicated `HandlerThread` and always call `image.close()` inside `try { ... } finally {}` for every acquired `Image`.
  - MUST: Tear down `CameraCaptureSession`, `CameraDevice`, `ImageReader`, and background thread deterministically in `onPause`/lifecycle stop.
  - DO NOT: Copy full-resolution RAW/YUV buffers onto the main UI thread or ignore `SENSOR_ORIENTATION` vs display rotation.
  - VERIFY: Verify repeated open/close camera cycles show flat native memory and correct capture rotation.
---

# Android Camera2 & RAW/DNG Buffer Safety

## Gotchas
- `ImageReader` stalls completely when `maxImages` are not closed; acquire latest frame carefully when previewing.
- Query `CameraCharacteristics` capabilities before requesting RAW_SENSOR streams or manual exposure ranges.
- Pair RAW `DngCreator` metadata with exact `CaptureResult` timestamps and orientation tags.

## When NOT to Use
- Standard photo picker flows using system intents without Camera2 pipelines.

---
id: ffmpeg-video-pipeline-hygiene
name: FFmpeg Video & Audio Pipeline Hygiene
description: Invoke FFmpeg safely with argument arrays, explicit colorspace/pixel-format tags, PTS/DTS sync, and atomic output finalization.
domain: embedded-media
facet: stack
scope: universal
roles: [backend, security, bugfix]
extensions: [.py, .go, .mjs, .ts, .cs, .rs, .sh]
keywords: [ffmpeg, ffprobe, video, audio, codec, h264, hevc, pix_fmt, yuv420p, colorspace, pts, dts, transcode]
composes_with: [color-science-lut-raw-pipeline, security-owasp-injection-guard]
overlaps_with: []
conflicts_with: []
priority: 78
card: |
  - MUST: Pass FFmpeg/FFprobe arguments as an argv array (never shell string interpolation) and always pass `-nostdin` in non-interactive pipelines.
  - MUST: Tag output pixel format and color metadata explicitly (`-pix_fmt yuv420p`, `-color_primaries`, `-color_trc`, `-colorspace`) and write to a temp file before atomic rename.
  - DO NOT: Leave partial corrupt outputs at the destination path on failure, or drop audio/video timebase sync when concat/trimming.
  - VERIFY: Probe output with `ffprobe -v error -show_streams -of json` checking resolution, codec, duration, and color tags.
---

# FFmpeg Video & Audio Pipeline Hygiene

## Gotchas
- Odd frame dimensions fail `yuv420p` encoding; round/pad dimensions to even numbers explicitly (`scale=trunc(iw/2)*2:trunc(ih/2)*2`).
- Distinguish `-ss` before `-i` (fast keyframe seek) vs after `-i` (frame-accurate seek).
- Always enforce process timeouts and drain `stderr` asynchronously to prevent pipe deadlocks.

## When NOT to Use
- Static image resizing without audio/video muxing or FFmpeg subprocesses.

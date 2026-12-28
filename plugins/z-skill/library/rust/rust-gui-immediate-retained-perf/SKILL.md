---
id: rust-gui-immediate-retained-perf
name: Rust Desktop GUI Performance (egui / iced / Tauri)
description: Maintain smooth frame budgets in Rust desktop GUIs by keeping I/O off the UI thread, evicting texture caches, and scaling HiDPI.
domain: rust
facet: stack
scope: universal
roles: [frontend, performance, bugfix]
extensions: [.rs, .wgsl]
keywords: [rust, egui, iced, tauri, slint, gui, desktop, frame budget, hidpi, texture cache, repaint, channel, mpsc]
composes_with: [rust-zero-panic-clippy, rust-async-tokio-hygiene]
overlaps_with: []
conflicts_with: []
priority: 76
card: |
  - MUST: Run disk, DB, network, and image decode work on background worker threads/Tokio tasks; deliver results to the UI loop via bounded channels + explicit repaint requests.
  - MUST: Bound and evict GPU texture caches explicitly, and avoid continuous spin-repaint loops when the UI is idle.
  - DO NOT: Call blocking `std::fs`, `reqwest::blocking`, or heavy sorting on every `update()` frame in immediate-mode GUIs.
  - VERIFY: Profile idle CPU usage, verify smooth resize/HiDPI crispness, and run `cargo test` + `cargo clippy`.
---

# Rust Desktop GUI Performance (egui / iced / Tauri)

## Gotchas
- In `egui`, pass `ctx.request_repaint()` only when animations or background messages arrive, not unconditionally.
- Virtualize large tables/logs (only build visible rows inside the scroll viewport).
- Handle window minimize (`0x0` viewport) and DPI scale factor changes cleanly.

## When NOT to Use
- Headless CLI tools or backend daemons with no GUI surface.

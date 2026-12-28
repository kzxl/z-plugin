---
id: c-embedded-firmware-safety
name: C/C++ Embedded & Firmware Safety
description: Write deterministic, memory-safe embedded C/C++ with fixed-width integers, bounds checks, ISR atomicity, and zero loop allocations.
domain: embedded-media
facet: stack
scope: universal
roles: [backend, bugfix, review, security]
extensions: [.c, .h, .cpp, .cc]
keywords: [embedded, firmware, mcu, isr, volatile, dma, watchdog, fixed-width, uint32_t, malloc, stack overflow, rt]
composes_with: [root-cause-4phase-diagnosis, adversarial-edge-fuzzing]
overlaps_with: []
conflicts_with: []
priority: 84
card: |
  - MUST: Use `<stdint.h>` fixed-width types, explicit buffer length parameters on every copy/parse, and check integer overflow before indexing/sizing.
  - MUST: Mark ISR-shared flags `volatile` (or C11 `_Atomic`), keep ISRs tiny with zero blocking calls, and disable interrupts only in minimal critical sections.
  - DO NOT: Call `malloc`/`free` inside real-time control loops or trust external UART/CAN/SPI packet lengths without clamping.
  - VERIFY: Compile with `-Wall -Wextra -Werror`, run host unit tests with ASan/UBSan where applicable, and verify stack/flash budgets.
---

# C/C++ Embedded & Firmware Safety

## Gotchas
- Avoid unaligned pointer casts and strict-aliasing violations; use `memcpy` for wire-format decoding.
- Always handle wrap-around safely on monotonic tick counters using unsigned subtraction: `(uint32_t)(now - start) >= timeout`.
- Pet hardware watchdogs only after health checks succeed, never unconditionally inside a timer ISR.

## When NOT to Use
- High-level managed web/cloud microservices.

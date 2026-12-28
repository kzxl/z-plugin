---
id: game-60hz-deterministic-tick
name: Deterministic 60Hz Game Tick Simulation
description: Fixed-timestep deterministic simulation loops decoupled from wall clocks, rendering frames, and network I/O.
domain: game
roles: [backend, architecture, bugfix]
extensions: [.cs, .ts]
keywords: [60hz, tick, gameloop, fixed timestep, deterministic, gameclock, replay, sim, simulation, arpg, simt]
conflicts_with: []
priority: 82
card: |
  - MUST: Drive game rules from an injected deterministic `GameClock` / tick index and seeded PRNG; never call `DateTime.UtcNow` inside simulation logic.
  - MUST: Clamp frame deltas (`dt <= 0.05s`) and decouple 60Hz ticks from DB/network I/O via bounded channels.
  - DO NOT: Run `await` database writes or blocking broadcasts directly inside the tick loop.
  - VERIFY: Confirm identical input sequences produce bit-identical outcomes across two seeded test runs.
---

# Deterministic 60Hz Game Tick Simulation

## Gotchas
- Keep line-of-sight and hit-reach checks re-evaluated on windup -> impact transitions (never trust initial cast range).
- Snapshot state cleanly for replays and time-travel debugging without holding mutable references.
- Separate simulation core from WPF/React rendering layers so headless sim tests run in milliseconds.

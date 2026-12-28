---
id: python-async-subprocess-safety
name: Python Asyncio & Subprocess Safety
description: Avoid event-loop blocking, shell injection, zombie processes, and swallowed cancellations in Python asyncio and subprocess code.
domain: python
facet: stack
scope: universal
roles: [backend, security, bugfix]
extensions: [.py]
keywords: [asyncio, subprocess, shell=true, timeout, taskgroup, event loop, await, create_subprocess_exec, python async]
composes_with: [security-owasp-injection-guard, python-uv-typing-hygiene]
overlaps_with: []
conflicts_with: []
priority: 80
card: |
  - MUST: Invoke commands with argument lists (`subprocess.run([...], shell=False, timeout=..., check=True)`); never pass untrusted input with `shell=True`.
  - MUST: Offload blocking CPU/disk calls from `asyncio` via `asyncio.to_thread` and re-raise `asyncio.CancelledError`.
  - DO NOT: Call `time.sleep`, `requests.get`, or un-timeouted `.communicate()` directly inside `async def` coroutines.
  - VERIFY: Test command timeout cleanup, non-zero exit propagation, and cancellation handling.
---

# Python Asyncio & Subprocess Safety

## Patterns
- Prefer `asyncio.TaskGroup` (Python 3.11+) so sibling task errors cancel cleanly without dangling tasks.
- Always pass `encoding="utf-8", errors="replace"` when capturing text output from child processes on Windows.
- Kill/reap timed-out child processes cleanly inside `TimeoutExpired` handlers.

## When NOT to Use
- Synchronous scripts with no concurrency or child process spawning.

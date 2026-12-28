---
id: python-uv-typing-hygiene
name: Python Typing, Ruff & Lockfile Hygiene
description: Write maintainable typed Python with pyproject.toml, uv lockfiles, ruff checks, and safe defaults avoiding mutable argument traps.
domain: python
facet: stack
scope: universal
roles: [backend, refactor, review]
extensions: [.py, .toml]
keywords: [python, uv, poetry, pyproject, mypy, pyright, ruff, typing, dataclass, pydantic, venv]
composes_with: [python-async-subprocess-safety, tdd-repro-first, adversarial-edge-fuzzing]
overlaps_with: []
conflicts_with: []
priority: 80
card: |
  - MUST: Add explicit type annotations on public functions, validate boundaries with `pydantic` or `dataclasses`, and keep dependencies pinned in lockfiles.
  - MUST: Use `None` sentinel (never mutable `[]`/`{}`) for default arguments, and catch specific exceptions instead of bare `except:`.
  - DO NOT: Leave `sys.path` hacks, unclosed file handles (always use `with`), or hardcoded environment paths in library code.
  - VERIFY: Run `ruff check`, `mypy`/`pyright` on touched modules, and `pytest` with exit code `0`.
---

# Python Typing, Ruff & Lockfile Hygiene

## Patterns
- Prefer `pathlib.Path` over string concatenation for cross-platform paths.
- Use `from __future__ import annotations` when supporting mixed Python 3.10+ typing syntax.
- Keep I/O encoding explicit (`encoding="utf-8"`) on every `open()` / `read_text()` / `write_text()`.

## When NOT to Use
- Quick one-off exploratory notebooks outside production packages.

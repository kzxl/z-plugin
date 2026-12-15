---
description: Open, initialize, check, or sync the Repo Wiki and interactive architecture diagram.
argument-hint: "[view|browser|init|map|page <slug>|stale|sync|update]"
---
Execute the requested Repo Wiki action using the `z-brain` MCP tool `zbrain_wiki` based on `$ARGUMENTS`:

- **Empty or `view`** (default): Call `zbrain_wiki(action: "view")` (with `open: false` so it opens directly inside the IDE's built-in side pane / MCP App viewer without popping up an external browser). On IDEs without built-in MCP App rendering, inform the user they can preview `.z-wiki/index.md` inside the editor or run `/wiki browser`.
- **`browser`**: Call `zbrain_wiki(action: "view", open: true)` to open `.z-wiki/viewer.html` in the system default browser.
- **`init`**: Call `zbrain_wiki(action: "init")` and summarize the initialized/updated modules and `.z-wiki/` Markdown output.
- **`map`**: Call `zbrain_wiki(action: "map")` and present the compact L0 module architecture map.
- **`page <slug>`**: Call `zbrain_wiki(action: "page", slug: "<slug>")` and present the module card, code citations, and linked gotchas.
- **`stale`**: Call `zbrain_wiki(action: "stale")` and list any drifted or newly added modules.
- **`sync`**: Call `zbrain_wiki(action: "sync", direction: "both")` to sync `.z-wiki/` Markdown edits with SQLite.
- **`update`**: Call `zbrain_wiki(action: "stale")`, inspect only `[STALE]` or `skeleton`-authored modules via `z-token` (`outline` / `read_symbol`), and enrich them with `zbrain_wiki(action: "update", ...)`.

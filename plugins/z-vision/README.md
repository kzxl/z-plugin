# z-vision

Sovereign Windows desktop perception and guarded precision agent arm for `z-plugin`. Dual-backend native Windows host with zero npm dependencies: prefers the standalone Rust `zvision-host.exe` (`ZeroDesktop-rs`) when deployed under `~/.z-plugin/z-vision/bin/zvision-host.exe` (or `ZVISION_RUST_HOST`), and falls back automatically with zero setup to C# 5 `ZVisionHost.exe` compiled on-the-fly via stock `.NET Framework 4.x` `csc.exe` (cached by SHA-256 hash).

> Part of the [`z-plugin` modular suite](../../README.md) — **Windows-only**, 100% standalone (zero cross-plugin dependencies) via `--preset desktop`.

## Quick Install (Windows Only)

```bash
# Cursor / Claude Code (z-vision only)
npx @kzxl/z-plugin init cursor --preset desktop
npx @kzxl/z-plugin init claude --only z-vision
```

From the `z-plugin` monorepo (Antigravity / ZCode on Windows):

```powershell
powershell -ExecutionPolicy Bypass -File install.ps1 -Preset desktop
# Or: powershell -ExecutionPolicy Bypass -File install.ps1 -Plugin z-vision
```

## Visual Demos

- **Token-Diet Observation (`dhash` + DWM bounds)**: ![Token-Diet Vision](https://raw.githubusercontent.com/kzxl/z-vision/main/assets/demo-vision-dhash.gif)
- **Virtual Mouse (`mode: "virtual"`)**: ![Virtual Mouse](https://raw.githubusercontent.com/kzxl/z-vision/main/assets/demo-virtual-mouse.gif)
- **Multi-Arrow Parallel (`zvision_parallel` + `ArrowOverlay.cs`)**: ![Multi-Arrow Parallel](https://raw.githubusercontent.com/kzxl/z-vision/main/assets/demo-multi-arrow-parallel.gif)

## Capabilities

- **Token-Diet Observation, OCR & Set-of-Marks (`zvision_windows`, `zvision_observe`, `zvision_ocr`)**:
  - Built-in `launch_exe` / `launch_args` and polling `wait_for` (`wait_state: "open"|"closed"`) on `zvision_windows`, returning both `bounds` (`DWMWA_EXTENDED_FRAME_BOUNDS`) and `client_bounds` (`GetClientRect`).
  - Cached UI Automation (UIA) tree (`with_uia: "full"|"diff"|"off"`, `only_interactive`, supported patterns, plus `SelectionPattern` readback for read-only ComboBoxes) hardened against transient COM disposal.
  - 64-bit Difference Hash (`dhash`) + `dirty_rect` + direct foreground `roi` capture: when `with_image: "auto"` suppresses redundant unchanged frames, `image_size` resets to unscaled `bounds` dimensions so coordinate mapping stays exact.
  - Automatic Set-of-Marks (`with_som: "off"|"auto"|"on"`) tagging non-UIA controls with `som_id` anchors, plus Per-Monitor DPI-aware capture and explicit `coord_space` (`image` | `window` | `client` | `screen`).
  - Stock `Windows.Media.Ocr` (WinRT) on Windows 10/11 returning lines, words, and absolute screen coordinates; degrades gracefully when unavailable.
- **Multi-Mode Actuation, Window Manager & Shapes (`zvision_act`, `zvision_parallel`)**:
  - **`mode: "auto"`**: Resolves the least-intrusive working path automatically — semantic UIA -> cached/probed `pen` (`PT_PEN`) or `virtual` verified via frame diff -> `physical` fallback.
  - **Semantic UIA (`mode: "uia"`)**: `click`, `set_value`, `expand`, `collapse`, `toggle`, `select_item`, `set_range`, and `scroll_into_view`.
  - **Virtual Mouse (`mode: "virtual"`)**: Resolves leaf child windows (`ChildWindowFromPointEx` + `ScreenToClient`) and posts `WM_MOUSEMOVE` / `WM_LBUTTON*` / `WM_MOUSEWHEEL` / `WM_CHAR` directly to `HWND` without hijacking the hardware cursor or stealing focus.
    - Click results carry `delivery`: `posted` (messages queued to an uncovered target), `bm_click` (a covered WinForms button, clicked through `BM_CLICK`; raises `Click`, not `MouseDown`/`MouseUp`/`MouseClick`) or `unverified` (with a `warning`). WinForms drops the `Click` of any other control while another window covers it. Nothing is sent to a window disabled by a modal dialog (`target_blocked`). `mode: "auto"` does not repeat a `bm_click` or blocked click with real input. `plan` and `parallel` lanes list the same messages in `warnings`.
  - **Physical & Pen (`mode: "physical"` / `"pen"` / `"touch"`)**: Pixel-center `SendInput` / `PT_PEN` with `restore_cursor`, `hover`, `modifiers`, `modifier_drag`, UTF-16/Vietnamese `KEYEVENTF_UNICODE` typing, STA clipboard-preserving `paste`, and hotkey chords (`key`).
  - **Window Manager & `#32770` File Dialogs**: `move_window`, `snap_window`, `minimize`, `maximize`, `restore`, `close_window`, and native `file_dialog` automation (address bar, filename box, Confirm/Open button).
  - **Visual Targeting & Vector Shapes**: Target controls by `som_id` or `template_path`, draw native geometry primitives (`draw_shape`: `bezier` / `ellipse` / `rect` / `polygon`), and execute up to 8 concurrent `zvision_parallel` lanes (`virtual` or `touch`) with numbered click-through topmost arrows (`ArrowOverlay.cs`).
- **1-RPC Batching, Branching, Assertions & Macros (`zvision_plan`)**:
  - Executes up to **200** steps in a single 1-RPC `plan_batch` with per-step `retry`/`backoff_ms` and UIA/visual waiters (`wait_control`, `wait_window`, `wait_ocr`, `wait_pixel_color`, `wait_template`, `wait_settle`, `wait_text`).
  - Supports conditional branching (`if_control`, `if_ocr`, `if_pixel`), end-to-end assertions (`assert_control`, `assert_ocr`, `assert_pixel`), and 0-token parameterized macro replay (`macro_action: save|run|list|delete`).
- **Visual & Structured Analysis (`zvision_analyze`)**:
  - `extract_table` (with `auto_scroll` / `max_pages` pagination for virtualized grids), `clipboard_get` / `clipboard_set` (`text` / `image` / `files` / `clear`), multi-scale `match_template` (`TemplateMatcher.cs`), tight-bbox `sample_pixels`, `find_color_bounds`, `vectorize_image`, and `compare_reference`.
- **Safety, Region Input-Lock HUD & Audit Log (`zvision_stop`)**:
  - One-use `observation_id` with window-drift validation (`<= 4px`) and Stop-generation invalidation.
  - Process tiers: UAC/credential helpers `blocked`; terminals/IDEs `click-only` by default (including `file_dialog`); EN/VI sensitive labels & destructive hotkeys (`Alt+F4`, `Win+R`, `close_window`) require `confirm_sensitive: true`.
  - Dimmed click-through `RegionLockOverlay` (`lock_region`, `lock_policy: "soft"|"strict"`, `status_text`, `follow_window`, `WDA_EXCLUDEFROMCAPTURE`, `<= 30s` TTL) managed via `act`/`plan` or `zvision_stop(action="lock"|"unlock"|"status_text")`.
  - Dedicated `WH_KEYBOARD_LL` emergency stop (`Esc` or `Ctrl+Alt+F12`), `InputLedger` key/button release, and secret-redacted JSONL audit logging (`~/.z-plugin/z-vision/audit.jsonl`).

## CLI Quick Usage

```bash
node plugins/z-vision/scripts/cli.mjs build
node plugins/z-vision/scripts/cli.mjs status
node plugins/z-vision/scripts/cli.mjs windows [filter]
node plugins/z-vision/scripts/cli.mjs observe [hwnd] [--image] [--no-uia|--diff-uia]
node plugins/z-vision/scripts/cli.mjs ocr [hwnd]
node plugins/z-vision/scripts/cli.mjs table [hwnd] [index]
node plugins/z-vision/scripts/cli.mjs clipboard [get|set-text <txt>|set-image <path>|clear]
node plugins/z-vision/scripts/cli.mjs match <hwnd> <template_path> [min_score]
node plugins/z-vision/scripts/cli.mjs macro [list|run <name> [hwnd]|delete <name>]
node plugins/z-vision/scripts/cli.mjs lock [unlock|<hwnd> [status_text]]
node plugins/z-vision/scripts/cli.mjs sample <hwnd> <x> <y>
node plugins/z-vision/scripts/cli.mjs vectorize <image_path> [w] [h]
node plugins/z-vision/scripts/cli.mjs stop [reset]
```

## Native Host Backends

Both backends implement the full 20-command NDJSON RPC contract. The Rust host does not check click delivery yet, so its virtual clicks are reported as `delivery: "unverified"`, and `test/vision-test.mjs` skips the delivery assertions for it.

`test/vision-test.mjs` runs its GUI section on a private Windows desktop, so it neither shows windows on your screen nor reacts to your mouse and keyboard. Only the clipboard is shared: it is used briefly and then restored. Set `ZVISION_TEST_VISIBLE=1` to run on the current desktop, or `ZVISION_SKIP_GUI=1` to skip the section.

| Env Variable | Values | Behavior |
| :--- | :--- | :--- |
| `ZVISION_HOST_BACKEND` | `auto` *(default)* \| `rust` \| `csharp` | `auto` uses Rust `zvision-host.exe` if found (`ZVISION_RUST_HOST`, `~/.z-plugin/z-vision/bin/zvision-host.exe`, or sibling `ZeroRust` release build), else falls back seamlessly to C# `ZVisionHost.cs` (`csc.exe`). |
| `ZVISION_RUST_HOST` | Absolute file path | Overrides the lookup path for standalone Rust `zvision-host.exe`. |

**Verified Benchmark (`640x420` WinForms Probe, `csc.exe` C# vs `zext-release` Rust):**

| Metric | C# Host | Rust Host | Delta |
| :--- | ---: | ---: | :--- |
| Cold Startup + `status` | `715.12 ms` | **`82.97 ms`** | **~8.6x faster** |
| Working Set RAM | `45.25 MB` | **`22.04 MB`** | **-51.3% RAM** |
| `observe` (`image + UIA`) | `163.96 ms` | **`109.87 ms`** | **~1.49x faster** |
| `ocr` (WinRT) | `51.13 ms` | **`50.23 ms`** | Parity (`IMemoryBufferByteAccess`) |
| `match_template` (3 scales) | `151.87 ms` | **`69.93 ms`** | **~2.17x faster** |

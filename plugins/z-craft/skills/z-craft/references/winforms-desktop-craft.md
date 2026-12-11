---
name: ui-winforms-desktop-craft
description: Use when building or polishing a WinForms/DevExpress form, dialog, or popup (XtraForm, error/confirm dialog, detail popup), when a form leaves empty bands, clips text, or ignores DPI, when splitting static layout into .Designer.cs, or when visually verifying a WinForms form without running the full app. Do not use for grid styling or theme palettes — use platform-mapping.md.
desc: WinForms/DevExpress form craft - Designer split, content-driven auto-fit, dialog anatomy, verified gotchas, and render-to-PNG verification.
rules: [R_UI, R_ANTI_SLOP, R_CANVAS_PROOF]
---
# WinForms & DevExpress Desktop Craft

Operative decisions for professional WinForms/DevExpress forms. Values come from [tokens.md](tokens.md); grid and theme code lives in [platform-mapping.md](platform-mapping.md) §1.

## 1. Workflow

1. **Split static from dynamic** (§2). Done when `.Designer.cs` owns every control, font, margin, anchor, and form property, and code-behind holds only binding, visibility, measured sizes, skin-resolved colors, and handlers.
2. **Fit to content** (§3). Done when no `MinimumSize` height or hardcoded `ClientSize` drives the final size.
3. **Apply dialog anatomy** (§4) for any modal popup.
4. **Render and inspect** (§6). Done when a PNG of every state (minimal, maximal, expanded, warning/error variants) shows zero clipped text, zero empty bands, and readable secondary text. Fix and re-render until all pass.

## 2. Static vs Dynamic Split

| Belongs in `.Designer.cs` | Belongs in code-behind |
| :--- | :--- |
| Control tree, `TableLayoutPanel` rows/columns, margins, padding, anchors | Text, `Visible` toggles, measured widths, final `ClientSize` |
| Fonts, `DXSkinColors.*` appearance tokens, `AutoScaleMode.Dpi` + `AutoScaleDimensions(96F, 96F)` | Colors resolved through `LookAndFeelHelper.GetSystemColor(LookAndFeel, SystemColors.X)` |
| Event wiring (`+= new EventHandler(this.btnX_Click)`) | Handler bodies, GDI+ drawn images |

- Declare every optional row in the Designer and toggle `Visible`; a hidden `TableLayoutPanel` child takes zero space. Create controls at runtime only for unbounded lists.
- `AutoScaleMode.Dpi` scales every Designer pixel. Multiply by `dpi / 96f` only for values computed in code (width clamps).
- Old-style `.csproj` (`TargetFrameworkVersion`): add `<Compile Include="X.Designer.cs"><DependentUpon>X.cs</DependentUpon></Compile>` beside the form entry. Edit the csproj with a text edit that preserves its encoding.
- Designer files use plain C# 7.3 syntax (no target-typed `new`, no expression-bodied members) so the VS Designer keeps loading them.

## 3. Content-Driven Auto-Fit

When a dialog's content varies, size it from content, never from a fixed frame:

1. Measure the widest line of every text label: `TextRenderer.MeasureText(line, label.Appearance.Font, Size.Empty, TextFormatFlags.NoPadding).Width + label.Padding.Horizontal`.
2. Clamp content width to `[320, 560] * scale`, add a 16px safety margin, then assign that `Width` to every wrapping `LabelControl` (`AutoSizeMode = Vertical`) **before** measuring height.
3. Host the body `TableLayoutPanel` (`AutoSize = true`, `GrowAndShrink`) at `Location (0,0)`, undocked, inside an `XtraScrollableControl` (`Dock = Fill`, `AutoScroll = true`). Dock the footer `Bottom`.
4. `ClientSize = (body.PreferredWidth, body.PreferredHeight + footer.Height)`, capped at 85% of `Screen.WorkingArea` height minus chrome; when capped, add `SystemInformation.VerticalScrollBarWidth` to width.
5. Set `StartPosition = Manual`; in `OnLoad`, re-fit, then center on the owner's bounds (or the cursor's screen) and clamp inside the working area. `CenterParent` centers using the pre-fit size.
6. On expand/collapse (technical details), re-fit, keep `Top` fixed, then clamp so `Bottom` stays inside the working area.

## 4. Dialog Anatomy (Error, Warning, Confirm)

Model: Windows 11 TaskDialog. Extends [components.md](components.md) §4.3.

| Zone | Spec |
| :--- | :--- |
| Caption bar | Short severity noun ("Error", "Warning"); the specific title lives in the body |
| Icon column | 52px; severity glyph drawn with GDI+ anti-aliasing at the scaled size (red circle + white ×, amber triangle + dark !). `SystemIcons` are 32px rasters and blur when scaled |
| Heading | `Segoe UI Semibold 12pt`, the specific failure ("Cannot save order"); hide the body line when it equals the heading |
| Body | `Segoe UI 9.75pt` cause; field errors as `• Field: message` bullets; hint in default text color at 9pt |
| Support card | Error code and trace ID in monospace on the surface fill, no border, padding `10,7` |
| Technical detail | Collapsed `MemoEdit` (read-only, mono, ~170px) behind a `HyperlinkLabelControl` disclosure link, shown only to roles that may see stack traces |
| Footer band | 56px, surface fill (`SystemColors.Control` via skin), 1px top divider painted in `ControlDark`; primary button rightmost with `DXSkinColors.FillColors.Primary`, secondary to its left, disclosure link left-aligned |
| Body surface | `SystemColors.Window` via skin, padding `24,22,24,20` |
| Behavior | `AcceptButton` and `CancelButton` = primary; `Ctrl+C` copies support info; play `SystemSounds.Hand` (error) or `Exclamation` (warning) in `OnShown` |

## 5. Verified Gotchas

| Symptom | Cause | Fix |
| :--- | :--- | :--- |
| Dialog always at minimum width | `Control.Visible` returns `false` for children until the parent is shown | Decide by text emptiness or a stored flag, never by reading `Visible` before `Shown` |
| Empty band under content | `MinimumSize` height or `Math.Max(floor, ...)` overrides the measured height | Remove height floors; size only from §3 |
| Wrapped label too tall | `LabelAutoSizeMode.Vertical` wraps at the default width before layout | Assign the final `Width` first (§3 step 2) |
| Secondary text unreadable | `DXSkinColors.ForeColors.DisabledText` fails 4.5:1 on white | Use default text color; separate hierarchy by size and weight |
| Wrong color drawn in GDI+ | `DXSkinColors.*` are deferred appearance tokens, not RGB | Use them only in `Appearance.*`; resolve with `LookAndFeelHelper.GetSystemColor` for painting or `BackColor` |
| Centering or DPI off when probing in ctor | `CreateGraphics()` forces handle creation | Read DPI with `Graphics.FromHwnd(IntPtr.Zero).DpiX`; `DeviceDpi` is unavailable on net462 |
| Text clipped at card edge | Measurement ignored label padding or renderer inset | Add `Padding.Horizontal` plus a 16px margin to the measured width |

## 6. Render-to-PNG Verification

Inspect real pixels before reporting done. Run under Windows PowerShell 5.1 (`powershell.exe -STA`), since PowerShell 7 cannot host .NET Framework WinForms assemblies:

```powershell
$bin = '<Project>\bin\Debug'
$dx  = 'C:\Program Files\DevExpress <ver>\Components\Bin\Framework'
Add-Type -AssemblyName System.Windows.Forms
Get-ChildItem $bin -Filter *.dll | ForEach-Object { try { [Reflection.Assembly]::LoadFrom($_.FullName) | Out-Null } catch { } }
foreach ($n in 'DevExpress.Data','DevExpress.Drawing','DevExpress.Utils','DevExpress.Data.Desktop','DevExpress.XtraEditors') {
    [Reflection.Assembly]::LoadFrom("$dx\$n.v<ver>.dll") | Out-Null
}
[DevExpress.LookAndFeel.UserLookAndFeel]::Default.SetSkinStyle('WXI')
$f = New-Object <Namespace.FormType>(<args>)
$f.StartPosition = 'Manual'; $f.Location = New-Object Drawing.Point(-3000, -3000)
$f.Show(); [Windows.Forms.Application]::DoEvents()
$bmp = New-Object Drawing.Bitmap($f.Width, $f.Height)
$f.DrawToBitmap($bmp, (New-Object Drawing.Rectangle(0, 0, $f.Width, $f.Height)))
$bmp.Save('<artifact-dir>\preview.png'); $f.Close()
```

- Preload DLLs with `LoadFrom`; an `AssemblyResolve` scriptblock recurses into a `StackOverflowException`.
- DevExpress assemblies sit in the GAC or install folder, not `bin` (`CopyLocal=false`); load them from `Components\Bin\Framework`.
- Reach interactive states (expanded details) by invoking the private handler through reflection before `DrawToBitmap`.
- Read each PNG with the image reader, compare against §4 and §5, and show the user the final PNGs.

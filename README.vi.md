# 🔌 z-plugin — Bộ công cụ Tối ưu Ngữ cảnh & Kiểm soát Chất lượng cho AI Coding Agent

[![Phiên bản](https://img.shields.io/badge/version-1.25.0-blue.svg)](package.json)
[![Môi trường](https://img.shields.io/badge/Runtime-Node.js%2022+-339933?logo=node.js)](https://nodejs.org)
[![Nền tảng](https://img.shields.io/badge/N%E1%BB%81n%20t%E1%BA%A3ng-Cursor%20%7C%20Claude%20Code%20%7C%20Antigravity%20%7C%20ZCode%20%7C%20Qoder%20%7C%20Windsurf-FF6F00)](https://github.com/kzxl/z-plugin)
[![Giao thức](https://img.shields.io/badge/Giao%20th%E1%BB%A9c-MCP%20JSON--RPC%202.0-8A2BE2)](https://modelcontextprotocol.io)
[![Kiểm thử](https://img.shields.io/badge/Tests-41%20b%E1%BB%99%20test%20%7C%20900%2B%20assertions-brightgreen)](package.json)
[![Giấy phép](https://img.shields.io/badge/Gi%E1%BA%A5y%20ph%C3%A9p-MIT-blue.svg)](LICENSE)

[English](README.md) · [Tiếng Việt](README.vi.md) · [Lộ trình phát triển](ROADMAP.md) · [Lịch sử cập nhật](CHANGELOG.md)

> **Chấm dứt lãng phí token, ngăn lỗi hồi quy và chỉ cài đúng thứ bạn cần.**  
> `z-plugin` là bộ công cụ MCP dạng module gọn nhẹ, thuần Node.js cho **Cursor**, **Claude Code**, **Google Antigravity**, **ZCode**, **Qoder**, **Codex**, và **Windsurf**. Bạn có thể bắt đầu chỉ với 1–2 plugin giải quyết đúng nỗi đau hiện tại — không cần cài hay hiểu cả 7 plugin ngay từ đầu.

---

## 🎯 Chọn đúng thứ bạn cần (Bắt đầu từ đây)

| Vấn đề bạn đang gặp | Nên dùng | Lệnh cài 1 dòng (Cursor / Claude) | Tài liệu |
| :--- | :--- | :--- | :--- |
| **Agent đọc cả file lớn / grep làm tốn 40k+ token** | `z-token` | `npx @kzxl/z-plugin init cursor --only z-token` | [z-token](plugins/z-token/README.md) |
| **Agent hay quên, lặp lại lỗi cũ qua từng phiên chat** | `z-token` + `z-brain` (`core`) | `npx @kzxl/z-plugin init cursor --preset core` | [z-brain](plugins/z-brain/README.md) |
| **Agent dừng sớm khi chưa test / sửa lặp lại lỗi cũ** | `core` (`z-token` + `z-runtime`) | `npx @kzxl/z-plugin init claude --preset core` | [z-token](plugins/z-token/README.md) |
| **Refactor hay làm gãy chỗ khác / sót bug & bảo mật** | Gói `quality` | `npx @kzxl/z-plugin init cursor --preset quality` | [z-gate](plugins/z-gate/README.md) |
| **Agent thiếu playbook chuẩn cho đúng stack/concern/workflow** | `z-skill` (có sẵn trong `quality`/`crew`) | `npx @kzxl/z-plugin init cursor --only z-skill` | [z-skill](plugins/z-skill/README.md) |
| **Agent sinh UI rác (gradient tím neon, nút bấm chết)** | Gói `ui` | `npx @kzxl/z-plugin init cursor --preset ui` | [z-craft](plugins/z-craft/README.md) |
| **Cần AI điều khiển phần mềm Windows (UIA/OCR/chuột)** | Gói `desktop` (`z-vision`) | `npx @kzxl/z-plugin init cursor --preset desktop` | [z-vision](plugins/z-vision/README.md) |

---

## ⚡ Khởi động nhanh trong 30 giây (Chọn theo Preset)

Không cần clone repo. Chạy trực tiếp ngay trong thư mục dự án và chọn preset phù hợp:

```bash
# Khuyên dùng cho đa số dev: tiết kiệm token + bộ nhớ dài hạn
npx @kzxl/z-plugin init cursor --preset core
npx @kzxl/z-plugin init claude --preset core

# Chỉ cài đúng 1 plugin lẻ
npx @kzxl/z-plugin init cursor --only z-token

# Chỉ cài tự động hóa Desktop Windows (UIA + WinRT OCR + SendInput)
npx @kzxl/z-plugin init cursor --preset desktop

# Gói kiểm soát chất lượng đầy đủ (token + brain + mind + gate + probe)
npx @kzxl/z-plugin init all --preset quality

# Hoặc cài toàn bộ 9 plugin (mặc định nếu không truyền --preset / --only)
npx @kzxl/z-plugin init all
```

### Bảng các Preset cài đặt

| Preset | Các plugin đi kèm | Phù hợp nhất cho |
| :--- | :--- | :--- |
| `core` | `z-token`, `z-brain` | **Nên bắt đầu từ đây:** Giảm tới 95% token + nhớ bài học xuyên phiên |
| `quality` | `z-token`, `z-brain`, `z-mind`, `z-gate`, `z-probe`, `z-skill` | Kỷ luật backend/full-stack, review taint bảo mật, test bác bỏ lỗi và skill portable |
| `ui` | `z-token`, `z-brain`, `z-craft` | Frontend & Desktop UI (chống AI slop + kiểm tra tương phản WCAG 2.1 AA) |
| `desktop` | `z-vision` | Tự động hóa GUI Windows độc lập (0 phụ thuộc plugin khác) |
| `crew` | `z-token`, `z-brain`, `z-crew`, `z-skill` | Điều phối đội multi-agent CLI kèm tự động chọn skill |
| `full` | Tất cả 9 plugin | Đầy đủ bộ công cụ (mặc định khi bỏ trống cờ) |

Đối với **Google Antigravity 2.0** và **ZCode**, đồng bộ đúng nhóm plugin cần dùng bằng PowerShell:
```powershell
# Khuyên dùng để bắt đầu gọn nhẹ
powershell -ExecutionPolicy Bypass -File install.ps1 -Preset core

# Hoặc cài lẻ 1 plugin / cài đầy đủ
powershell -ExecutionPolicy Bypass -File install.ps1 -Plugin z-token
powershell -ExecutionPolicy Bypass -File install.ps1
```

Trên **Linux / macOS**:
```bash
./install.sh --preset core
# Hoặc cài lẻ: ./install.sh z-token
```

Đối với **Qoder Desktop**, tải `z-plugin-qoder-<phiên bản>.zip` từ [bản phát hành mới nhất](https://github.com/kzxl/z-plugin/releases/latest) rồi nhập bằng trình cài Plugin của Qoder (xem [Qoder Desktop](#qoder-desktop)).

### Các lệnh CLI hay dùng

```bash
# Chạy bộ định tuyến nhận thức & tóm tắt tiền kiểm đa plugin trong 1 lệnh
npx @kzxl/z-plugin route "Sửa lỗi deadlock đồng bộ tồn kho" --file src/StockService.cs

# Review diff bảo mật, NEV, Anti-Slop chuẩn hóa và bài học cũ
npx @kzxl/z-plugin review

# Quét bề mặt rủi ro & lỗ hổng độ phủ test (Falsification-First)
npx @kzxl/z-plugin probe src/OrderService.cs

# Quét Anti-Slop theo git diff hoặc đo tương phản token CSS chuẩn WCAG 2.1 AA
npx @kzxl/z-plugin lint --diff
npx @kzxl/z-plugin lint --tokens src/styles/globals.css

# Tóm tắt tác động trước khi sửa file, Repo Wiki, Execution/Eval Harness, khám sức khỏe hoặc dashboard
npx @kzxl/z-plugin preflight src/OrderService.cs
npx @kzxl/z-plugin wiki map
npx @kzxl/z-plugin harness status
npx @kzxl/z-plugin harness sessions
npx @kzxl/z-plugin harness accept "npm test"
npx @kzxl/z-plugin eval
npx @kzxl/z-plugin doctor
npx @kzxl/z-plugin demo
npx @kzxl/z-plugin dashboard --open
```

---

## 💥 Tại sao cần `z-plugin`? (Trước vs. Sau)

| Nỗi đau thực tế khi dùng AI Agent | Khi kích hoạt `z-plugin` | Hiệu quả đo lường |
| :--- | :--- | :---: |
| **Tràn bộ nhớ ngữ cảnh (Context Blowout):** Agent đọc cả file vài nghìn dòng hoặc `grep` không giới hạn, ngốn 40k–80k token mỗi lượt. | **AST Context Diet (`z-token`):** Chỉ trích xuất chữ ký method và đọc đúng khoảng dòng cần sửa; chặn đọc file quá khổ. | **Tiết kiệm 95.5% Token** |
| **Lỗi ngầm hồi quy (Breaking Regressions):** Refactor hàm A làm gãy 6 service liên quan ở xa mà agent không hề hay biết. | **Call-Graph <2ms (`z-token`):** Thuật toán BFS tìm đường gọi hàm ngắn nhất (`trace_path`) xuyên qua Interface và CQRS. | **0 Lỗi Hồi quy** |
| **Lỗ hổng bảo mật tiềm ẩn:** Agent truyền trực tiếp biến từ người dùng vào câu SQL hoặc lệnh thực thi hệ thống (`exec`). | **Taint Analysis (`z-gate`):** Phân tích luồng dữ liệu vào các điểm nhạy cảm, nhận biết sớm các mệnh đề guard (`if return`). | **Chống Taint Flow** |
| **AI "mất trí nhớ" (Amnesia):** Cứ mở phiên chat mới là agent lại quên hết kinh nghiệm xử lý lỗi, lặp lại cùng một sai lầm cũ. | **Bộ nhớ dài hạn (`z-brain`):** Lưu trữ SQLite WAL cục bộ với tìm kiếm lai BM25 + Trigram để gọi lại bài học cũ tức thì. | **Học liên tục** |
| **Code rác & AI Slop:** Agent tự ý chèn màu gradient tím neon, shadow quá khổ, tạo nút bấm chết (`onClick={() => {}}`). | **Anti-Slop AST Linter (`z-craft`):** Bắt buộc tuân thủ token màu của dự án và ma trận 4 trạng thái giao diện (4-State UX). | **Điểm chuẩn $\ge$ 90/100** |
| **Tự động hóa Desktop bị mù giao diện:** Agent click lệch DPI, chiếm dụng chuột người dùng hoặc bó tay trước control không có nhãn UIA. | **Cánh tay Desktop Độc lập (`z-vision`):** Host C# 5 tự biên dịch kèm `dhash`, định vị UIA/OCR/SoM, `mode: "auto"` (`virtual`/`pen`/`physical`) và HUD khóa vùng nhập. | **Batch 200 bước 1-RPC** |
| **Test chỉ phủ Happy-Path & Điểm mù:** Agent sinh test dễ dãi luôn pass, bỏ sót race condition TOCTOU hoặc lỗi tương tác kép. | **Khám phá Rủi ro & Ma trận Test (`z-probe`):** Quét Zwicky 7 trục, phản biện mù, bảo vệ rủi ro thảm họa và đặc tả test bác bỏ lỗi. | **Falsification-First** |
| **Dừng sớm khi chưa test & Vòng lặp sửa-fail:** Agent sửa code rồi dừng ngang hoặc vá mù quáng một lỗi test lặp đi lặp lại. | **Execution & Eval Harness (`z-runtime` + `z-token`):** Lưu trạng thái phiên không daemon, phát hiện thrash 3 chu kỳ, cổng `Stop` (`off \| warn \| enforce`) có circuit breaker, handover liên phiên và bộ đo A/B 12 kịch bản (`eval:harness`, gồm Cursor). | **Bắt lỗi ≥85% / 0% Chặn nhầm** |

---

## 🧩 Bộ module chia 3 tầng (Dùng tới đâu cài tới đó)

Mỗi plugin đều chạy độc lập qua MCP và tự giảm cấp an toàn khi không cài các plugin còn lại.

- **Tầng 1 — Cốt lõi (Khuyên bắt đầu):** [`z-token`](plugins/z-token/README.md) (Tiết kiệm token & Call-Graph) · [`z-brain`](plugins/z-brain/README.md) (Bộ nhớ dài hạn & Pre-flight brief)
- **Tầng 2 — Chất lượng & Kiểm thử:** [`z-mind`](plugins/z-mind/README.md) (58+ nguyên tắc & điều phối) · [`z-gate`](plugins/z-gate/README.md) (Taint & Audit trước commit) · [`z-probe`](plugins/z-probe/README.md) (Khám phá rủi ro & Test matrix)
- **Tầng 3 — Chuyên biệt (Cài thêm khi cần):** [`z-craft`](plugins/z-craft/README.md) (Chống AI slop & UI 4 trạng thái) · [`z-vision`](plugins/z-vision/README.md) (Thị giác & điều khiển Desktop Windows) · Các gói DLC theo workspace qua `.project-rule.md` `extensions: [...]` ([`dlc-erp`](extensions/dlc-erp), [`dlc-desktop-devexpress`](extensions/dlc-desktop-devexpress), [`dlc-security`](extensions/dlc-security), [`dlc-web`](extensions/dlc-web))

```
                    ┌──────────────────────────────────────────────┐
                    │      AI Coding Agent (Cursor / Claude / ...)  │
                    └──────────────────────┬───────────────────────┘
                                           │ Giao thức MCP JSON-RPC / CLI
                    ┌──────────────────────▼───────────────────────┐
                    │          z-runtime (Bộ định tuyến nhận thức)  │
                    └──────┬──────────┬──────────┬──────────┬──────┘
                           │          │          │          │
             ┌─────────────▼┐   ┌─────▼────────┐ │    ┌─────▼────────┐
             │   z-token    │   │   z-brain    │ │    │   z-craft    │
             │ Tiết kiệm    │   │ Bộ nhớ dài hạn│ │   │ Diệt AI Slop │
             │ token & AST  │   │ SQLite FTS5  │ │    │ 4-State UX   │
             └──────────────┘   └──────────────┘ │    └──────────────┘
             ┌─────────────────────────┬─────────▼──────────┬────────────────┐
             │     z-mind & z-gate     │      z-probe       │    z-vision    │
             │ Chuẩn mực & Kiểm soát   │ Rủi ro & Test Gen  │ Thị giác Win32 │
             └─────────────────────────┴────────────────────┴────────────────┘
```

### 1. 🛡️ `z-token` — Tường lửa Token & Phân tích Call-Graph
- **Tiết kiệm token kỷ lục:** Giảm tới **95.5% token** khi đọc các file lớn và **99.2% token** khi đọc log build nhiều warning.
- **Multiline AST Outline:** Trích xuất nhanh chữ ký class, hàm, method (hỗ trợ gộp chữ ký C#/TypeScript nhiều dòng) kèm số dòng cho hơn 16 ngôn ngữ (`outline`).
- **Tìm kiếm thích ứng & Legacy Encoding:** Tự động co context xuống 1 dòng khi kết quả thưa ($\le 10$ matches) và tự fallback `windows-1258` cho các file ERP cũ không phải UTF-8.
- **Call-Graph BFS <2ms:** Tìm đường dẫn gọi hàm ngắn nhất giữa 2 hàm/lớp bất kỳ (`trace_path`), tự động bắc cầu giữa Interface (`IService` ↔ `Service`) và MediatR/CQRS.
- **Tính toán bán kính ảnh hưởng (Blast Radius):** Cảnh báo agent khi sửa các "God Node" có quá nhiều class phụ thuộc.

### 2. 🧠 `z-brain` — Bộ nhớ dài hạn & Truy vết bài học kinh nghiệm
- **Ghi nhớ liên phiên:** Tự động lưu và truy xuất các giải pháp sửa lỗi, bài học kiến trúc, và gotcha giữa các phiên làm việc khác nhau.
- **Tìm kiếm lai đa ngôn ngữ (Cross-Lingual Semantic Recall):** Kết hợp SQLite FTS5 BM25 với từ điển khái niệm kỹ thuật Việt↔Anh và fallback TF-IDF Trigram Cosine (0 dependency), đạt **100% Hit@1** lexical và **100% Recall@5** trên câu hỏi diễn đạt lại khác từ khóa (`p95 <= 1.26ms`).
- **Nén thế hệ & Thay thế theo thời gian (`zbrain_compact`, `superseded_by`):** Gom cụm các bài học lặp lại ($\ge 3$) thành block chuẩn hóa (`canonical_block`) và tự ẩn các atom lỗi thời (`R_ACP`).
- **Mở rộng ngữ cảnh từng bước (Progressive Disclosure):** Chỉ nạp mục lục tóm tắt L0 (~30 token/bài học) trước khi làm; chỉ tải chi tiết L2 khi thật sự cần thiết.
- **Lịch sử sửa file tự động:** Hook của host ghi mọi lần sửa file (tool, số dòng thêm/xóa, patch đã che secrets) vào `file_events`; watcher theo dõi git và lượt reconcile bù cho host không có hook, không cần ghi log thủ công.
- **Chỉ mục file workspace:** `file_index` lưu path, mtime, size, hash, ngôn ngữ và số symbol; `zbrain_history`, `zbrain_changes`, `zbrain_impact` trả lời file đã đổi gì và phụ thuộc gì.
- **Pre-flight Brief:** `zbrain_impact(file, brief: true)` (hoặc `z-brain preflight <file>`) trả về bản tóm tắt trước khi sửa, giới hạn cứng ~300 token: churn 30 ngày, blast radius và God Node từ call graph, file cùng sửa, file test bị ảnh hưởng, gotcha cũ và invariant `z-mind` tương ứng. Thiếu cache hoặc plugin thì tự giảm cấp, không lỗi.
- **Một bộ nhớ cho mọi IDE:** database nằm tại `~/.z-plugin/brain.sqlite` (ghi đè bằng `ZBRAIN_DB_PATH`), nên tri thức học ở Qoder, ZCode hay Antigravity đều dùng chung. DB thời 1.8 trở về trước được tự động adopt, `PRAGMA user_version` chặn nâng cấp schema sai hướng, và `z-brain db info|backup|restore|import` quản trị dữ liệu.
- **Câu trả lời có trần token:** lịch sử chỉ hiện 10–12 event mới nhất, tối đa 2 patch preview ngắn; timeline và thông tin file cắt bớt summary dài để tra cứu không phình ngữ cảnh.
- **Hàng đợi ghi bất đồng bộ (`AsyncHarvestQueue`):** Điều phối khóa ghi SQLite khi có nhiều sub-agent hoạt động đồng thời, kèm spool JSONL khi database bận.

### 3. ⚖️ `z-mind` — Bộ khung tư duy kỹ thuật & Điều phối tập trung
- **58+ Nguyên tắc bất biến:** Tự động áp dụng SOLID (`R_CORE`), Test-Driven Development (`R_TDD`), Net Engineering Value (`R_NEV`), và Bằng chứng thực nghiệm (`R_PROOF`).
- **Điều phối nhận thức trực tiếp (`zmind_route`):** Nối trực tiếp `z-runtime` `orchestrateTask()` — phân loại tác vụ, phân bổ ngân sách token và tổng hợp invariant `z-mind`, gotcha `z-brain`, blast radius `z-token` cùng gợi ý `z-craft`/`z-gate` trong 1 lượt gọi.
- **Chẩn đoán lỗi 4 giai đoạn & Gói DLC theo workspace:** Cô lập nguyên nhân gốc rễ và tự nạp các gói rule mở rộng theo từng workspace qua `dlc-loader` (`dlc-erp`, `dlc-desktop-devexpress`, `dlc-security`, `dlc-web`).

### 4. 🔍 `z-gate` — Tái sử dụng code, Taint Analysis & Đánh giá trước commit
- **Tận dụng tài nguyên sẵn có (`R_REUSE`):** Quét các hàm tiện ích (`Helpers/`, `Extensions/`) có sẵn trong repo, ngăn agent viết code trùng lặp vô ích.
- **Phân tích luồng dữ liệu bẩn (`trace_data_flow`):** Phát hiện nguy cơ SQL Injection, Command Injection trước khi code chạy.
- **Audit Diff thống nhất (`zgate_review`):** Chặn "Wrapper Hell", bẫy deadlock sync-over-async (`.Result`, `.Wait()`), phình dòng code sản phẩm (loại trừ file test), tự nạp các gói DLC theo workspace qua `dlc-loader`, và ủy quyền kiểm tra UI trực tiếp sang linter canonical của `z-craft`.

### 5. ✨ `z-craft` — Linter chống AI Slop chuẩn hóa & Tay nghề UI
- **Linter Anti-AI-Slop chuẩn hóa (`AS-01..AS-12`, `AS-C1..AS-C5`, `AS-I1`, `AS-S1`, `AS-D1..AS-D8`):** Kiểm tra kỷ luật design token, bề mặt phẳng, motion chạy 1 lần (`enterprise`/`expressive` GSAP allowlist), suppression có lý do (`anti-slop-ignore`), quét `--diff`, và **đo tương phản CSS chuẩn WCAG 2.1 AA** (`--tokens`).
- **Ma trận 4 trạng thái & Scaffolder (`zcraft_spec`, `zcraft_scaffold`):** Sinh đặc tả và mã nguồn mẫu đạt điểm 100/100 cho React/Tailwind, WPF XAML và WinForms DevExpress.
- **Preview tương thích Host & Topology Canvas thật (`zcraft_preview`, `z-plugin canvas`):** Sinh preview chuẩn CSP Antigravity (`gstatic` Tailwind + CSS vars của host + `<agent-embed>`) và đồ thị SVG tương tác từ dữ liệu symbol thực tế của workspace.
- **Cỗ máy thời gian (`zcraft_checkpoint`):** Chụp checkpoint 1 cú click để thử nghiệm thiết kế giao diện mà không làm bẩn lịch sử Git.

### 6. 👁️ `z-vision` — Thị giác Desktop Windows & Cánh tay Tác vụ Chính xác
- **Host Native 0 Dependency & Quan sát Tiết kiệm Token:** Tự biên dịch `ZVisionHost.exe` từ C# 5 bằng `.NET Framework 4.x` `csc.exe` có sẵn, kết hợp lọc frame trùng bằng 64-bit `dhash`, chụp trực tiếp ROI vùng foreground, UIA cache/diff (hỗ trợ `SelectionPattern`), gắn nhãn Set-of-Marks (`with_som`), hệ tọa độ tường minh và OCR `Windows.Media.Ocr` (WinRT).
- **Điều khiển Đa chế độ & HUD Khóa Vùng (`zvision_act`, `zvision_parallel`, `zvision_stop`):** Tự chọn `mode: "auto"` (UIA -> probe/cache `pen` hoặc `virtual` qua diff khung hình -> `physical`), quản lý cửa sổ (`move_window`, `snap_window`, hộp thoại `#32770` `file_dialog`), vẽ vector nguyên bản (`draw_shape`), chạy song song tối đa 8 luồng `zvision_parallel`, và bảo vệ vùng thao tác bằng lớp phủ làm mờ `RegionLockOverlay` kèm dừng khẩn cấp `Esc` / `Ctrl+Alt+F12`.
- **Batch 200 bước 1-RPC, Rẽ nhánh & Macro (`zvision_plan`):** Thực thi `plan_batch` kèm `retry` từng bước, bộ chờ UIA/OCR/pixel/template, rẽ nhánh điều kiện `if_*`, kiểm chứng E2E `assert_*`, và phát lại macro tham số hóa tốn 0 token (`macro_action`).
- **Phân tích Trực quan & Audit Log Đã che Bí mật (`zvision_analyze`):** Đọc bảng phân trang (`extract_table` + `auto_scroll`), đọc/ghi `clipboard` (`text`/`image`/`files`), so khớp mẫu đa tỉ lệ (`match_template`), vector hóa ảnh raster, và ghi nhật ký JSONL đã che thông tin nhạy cảm.

### 7. 🔬 `z-probe` — Khám phá Rủi ro Đối nghịch & Ma trận Test Bác bỏ Lỗi
- **Quét Zwicky 7 trục & Phát hiện Lỗi Cấu trúc:** Trích xuất neo `FACT` theo `file:line`, bắt thiếu `try/finally` (`MISSING_FINALLY_GUARD`), race check-then-act (`TOCTOU_CHECK_THEN_ACT`), và phát hiện bộ test chỉ phủ happy-path hoặc mock chết.
- **Chống Tự huyễn & Bảo vệ Tail-Risk:** Khóa 6 lớp nhận thức luận (cấm LLM tự phong `FACT`), gộp trùng trigram cosine, tổng hợp lỗi kép (`CONJUNCTION_OF`), và giữ ngưỡng thảm họa (`severity >= 0.75`).
- **Phản biện Mù & Đặc tả Test (`zprobe_challenge`, `zprobe_testplan`, `zprobe_record`):** Tạo phong bì mù cho Skeptic phản biện, biên dịch skeleton test (`FailureTrigger` + `ExpectedRedSignal`) cho `xunit`/`nunit`/`vitest`/`jest`/`pytest`/`z-vision`, và hiệu chuẩn độ chính xác theo trục.
- **Chế độ Cố vấn UX/UI & Design DNA Liên App (`mode: "advisor"`, tùy chọn):** Bắt tín hiệu cấu trúc UX/UI đa file (kèm cầu nối tùy chọn `z-craft` `craft_lint` & `ui_snapshot`), phản biện chống bloat để xuất ma trận tối đa 5 đề xuất, và tự học gu thiết kế (`PREFER`/`AVOID`) chuyển giao hợp ngữ cảnh giữa các app.

---

## 📦 Các module & Extension trong Monorepo

| Thành phần | Loại | Phiên bản | Trọng tâm & Tính năng chính |
| :--- | :---: | :---: | :--- |
| [**`z-runtime`**](packages/z-runtime) | **Kernel** | `1.25.0` | **Vi nhân điều phối & Execution Harness:** Dùng chung MCP stdio/SQLite helper, `capability-loader` theo manifest & `dlc-loader` theo workspace, EventBus, Service Registry, Router <1ms & cổng `Stop` có circuit breaker. |
| [**`z-token`**](plugins/z-token) | **Plugin** | `1.25.0` | **Tối ưu ngữ cảnh & Call-Graph:** BFS tìm đường gọi hàm <2ms (`trace_path`), Blast radius, AST outline, Capped search, Lọc log build. |
| [**`z-brain`**](plugins/z-brain) | **Plugin** | `1.25.0` | **Bộ nhớ dài hạn:** SQLite WAL nhúng, Tìm kiếm lai BM25 + Trigram, Đồ thị bài học gotchas, Hàng đợi ghi bất đồng bộ, Lịch sử sửa file và chỉ mục file tự động, Pre-flight Brief giới hạn token, một database dùng chung theo user. |
| [**`z-mind`**](plugins/z-mind) | **Plugin** | `1.25.0` | **Hệ điều hành nhận thức:** Các nguyên tắc kỹ thuật cốt lõi theo 6 trụ cột, Quy trình sửa lỗi 4 pha, Cổng đánh giá Net Engineering Value. |
| [**`z-gate`**](plugins/z-gate) | **Plugin** | `1.25.0` | **Cổng an toàn & Review:** Phân tích luồng Taint, Tận dụng helper có sẵn (`R_REUSE`), Audit diff trước khi commit, Git & secret PreToolUse hook. |
| [**`z-craft`**](plugins/z-craft) | **Plugin** | `1.25.0` | **Tay nghề phần mềm (Craftsmanship):** Linter diệt AI slop, Sinh đặc tả UX 4 trạng thái, Canvas topology đồ thị lực SVG, Snapshot giao diện. |
| [**`z-vision`**](plugins/z-vision) | **Plugin** | `1.25.0` | **Thị giác Desktop & Cánh tay Tác vụ:** Tự chọn host C#/Rust native, dHash/UIA/WinRT OCR/SoM, điều khiển auto/virtual/pen/physical, HUD khóa vùng nhập, batch 200 bước kèm macro/assertion và audit log đã che bí mật. |
| [**`z-probe`**](plugins/z-probe) | **Plugin** | `1.25.0` | **Khám phá Rủi ro, Ma trận Test & Cố vấn Thiết kế:** Đồ thị PDAG SQLite cục bộ theo workspace, quét 7 trục + TOCTOU/`finally`, phản biện mù, đặc tả test bác bỏ lỗi, hiệu chuẩn bắt bug và chế độ cố vấn UX/UI & Design DNA liên app (`mode: "advisor"`). |
| [**`z-crew`**](plugins/z-crew) | **Plugin** | `1.25.0` | **Điều phối đội Multi-Agent CLI:** Daemon thuần Node.js, roster động, định tuyến theo role, cô lập worktree, merge queue Refinery, giao diện văn phòng isometric, inbox bền vững và hỗ trợ `aip-cli`. |
| [**`z-skill`**](plugins/z-skill) | **Plugin** | `1.25.0` | **Kho Skill Portable & Bộ chọn trực giao:** 64 playbook universal + 22 skill plugin (86 tổng), ghép `stack`/`concern`/`workflow` (`<= 550` tok, `<5ms`), Portability Lint, Yield feedback bất đối xứng và Distiller an toàn. |
| [**`dlc-erp`**](extensions/dlc-erp) | **DLC** | `1.25.0` | **Phần mở rộng ERP:** Kiểm toán số học tài chính (`decimal` vs `double`), Quy trình bàn giao kho WMS 2 bước, Khóa chống xung đột SQL `UPDLOCK`. |
| [**`dlc-desktop-devexpress`**](extensions/dlc-desktop-devexpress) | **DLC** | `1.25.0` | **Phần mở rộng WinForms / DevExpress:** Bắt lỗi `BindingSource`, `Application.DoEvents` gây reentrancy và cập nhật UI khác thread không marshaling. |
| [**`dlc-security`**](extensions/dlc-security) | **DLC** | `1.25.0` | **Phần mở rộng Bảo mật:** Chặn deserialization không an toàn (`BinaryFormatter`), bypass chứng chỉ TLS, hàm băm/mã hóa yếu và chèn lệnh SQL/Shell. |
| [**`dlc-web`**](extensions/dlc-web) | **DLC** | `1.25.0` | **Phần mở rộng Web:** Rule Next.js App Router / Tailwind token / WCAG cùng gate chặn secret client, thiếu alt ảnh, arbitrary Tailwind, và fetch trong page. |

---

## 💻 Hướng dẫn cài đặt theo từng IDE / Agent

### Qoder Desktop

Yêu cầu Node.js >=22.13 có `node:sqlite` và lệnh `node` trong PATH. Từ thư mục repository, chạy:

```bash
npm run package:qoder
npm run test:qoder
```

Gói được tạo tại `dist/z-plugin-qoder-<phiên bản>.zip` (cũng được đính kèm trong mỗi GitHub Release), với `.qoder-plugin/plugin.json` ở gốc ZIP. Nhập ZIP bằng trình cài Plugin của Qoder; script đóng gói không cài đặt hoặc thay đổi cấu hình người dùng. Nếu ZIP đã tồn tại, script từ chối ghi đè: di chuyển bản cũ trước khi đóng gói lại.

Gói gồm 6 MCP server và 10 Skill được điều chỉnh cho Qoder. MCP sử dụng `${QODER_PLUGIN_ROOT}`; mặc định công cụ làm việc trong thư mục hiện tại của tiến trình do host cung cấp. Nếu host không khởi chạy trong workspace dự án, đặt biến môi trường `Z_PLUGIN_WORKSPACE` thành đường dẫn dự án tuyệt đối trước khi khởi chạy Qoder. Giữ nguyên các biến cấu hình như `ZBRAIN_DB_PATH`, `ZERO_TOKEN_CONFIG` và `ZERO_TOKEN_DATA` khi cần vị trí dữ liệu riêng.

Gói không chứa hooks, agents, commands, UI registration, DLC ERP hoặc cấu hình riêng của máy; không tự tải extension từ thư mục Antigravity/ZCode. Không dùng `install.ps1` để cài Qoder. Skill không tự lưu memory, commit, cài Git hook hoặc khôi phục checkpoint. `zmind_init` vẫn dùng template host cũ nên không chạy tự động.

Kiểm thử gói xác minh cấu trúc ZIP, cú pháp runtime, handshake MCP, danh sách tool, một tool cơ bản trên mỗi server và workspace override trong môi trường tạm. Đây chưa phải bằng chứng Qoder Desktop đã nạp plugin hoặc mọi tool đã hoạt động; UI và luồng cài thực tế cần được kiểm tra riêng.

### Cursor
Chạy lệnh `npx @kzxl/z-plugin init cursor`. Lệnh sẽ tự động tạo:
- `.cursorrules`: Hướng dẫn Cursor tuân thủ 58 nguyên tắc kỹ thuật và ưu tiên gọi các công cụ tiết kiệm token.
- `.cursor/mcp.json`: Đăng ký máy chủ MCP cung cấp `outline`, `search`, `trace_path`, `zbrain_fetch`, và `zgate_review`.

### Claude Code
Cài dạng plugin chuẩn Claude Code (khuyên dùng — gồm MCP servers, skills, commands, agents và hooks):
```bash
claude plugin marketplace add kzxl/z-plugin
claude plugin install z-token@z-plugin z-brain@z-plugin z-mind@z-plugin z-gate@z-plugin z-craft@z-plugin z-vision@z-plugin z-probe@z-plugin z-crew@z-plugin z-skill@z-plugin
```

Hoặc scaffold theo từng dự án bằng `npx @kzxl/z-plugin init claude`. Lệnh sẽ tạo:
- `CLAUDE.md`: Bản tóm tắt nguyên tắc kỹ thuật ngắn gọn dành cho Claude Code CLI.
- `.mcp.json`: Danh sách endpoint MCP (định dạng MCP cấp dự án của Claude Code).
- `.claude/commands/wiki.md`: Lệnh slash `/wiki`.

### Google Antigravity 2.0 & ZCode
Chạy lệnh PowerShell:
```powershell
powershell -ExecutionPolicy Bypass -File install.ps1
```
Lệnh sẽ đồng bộ plugin đã chọn cùng `packages/z-runtime` vào `~/.gemini/config/` (và `~/.zcode/` khi truyền `-Target zcode|all`), đăng ký MCP và kích hoạt các hook một tiến trình (`PreToolUse`, `PostToolUse`, `Stop`, `SessionStart`). Dùng `-Development` nếu muốn tạo liên kết thay vì sao chép.

### Codex
Chạy `node tools/agent-bridge.mjs export codex`. Lệnh tạo `AGENTS.md`, bổ sung các bảng `[mcp_servers.z-*]` còn thiếu vào `.codex/config.toml` (giữ nguyên bảng cũ) và cài `.codex/hooks.json` để mọi lần sửa file qua `apply_patch` được ghi vào z-brain.

### Qoder Desktop (hook cấp dự án)
Gói plugin Qoder không kèm hook; z-brain vẫn tự động nhờ watcher và lượt reconcile git trong MCP server ở lần gọi tool đầu tiên. Nếu muốn hook cấp dự án, chạy `node tools/agent-bridge.mjs export qoder`: lệnh merge sâu `.qoder/settings.json`, giữ nguyên `mcpServers` và nhóm hook đã có.

### Antigravity (hook cấp dự án)
Chạy `node tools/agent-bridge.mjs export antigravity` để merge `.agents/hooks.json` dưới nhóm `z-brain` và đăng ký MCP trong `.agents/mcp_config.json`, không ghi đè cấu hình có sẵn.

### Windsurf, Copilot, Cline, Codex, Qoder, Antigravity
Chạy lệnh `npx @kzxl/z-plugin init all` để tạo cấu hình cho Cursor, Claude Code, Windsurf, Cline, Copilot, Codex, Qoder và Antigravity trong một lần. Copilot chỉ nhận instructions (không có cấu hình MCP). Continue và Roo Code chưa được hỗ trợ.

---

## 🗺️ Repo Wiki (`z-wiki`) — Trình xem kiến trúc tương tác

Tạo bản đồ kiến trúc bền vững kết hợp đồ thị phụ thuộc module của `z-token` với tóm tắt ngữ nghĩa FTS5 của `z-brain` và cơ chế tự động phát hiện trang cũ (`[STALE]`):

![Demo z-wiki Interactive Repo Wiki & Architecture Viewer](docs/assets/z-wiki-demo.jpg)

- **Sơ đồ phụ thuộc nhóm module & mã nguồn Mermaid:** Quan sát các cạnh liên module, hub trung tâm, điều chỉnh zoom/layout trực tiếp hoặc chuyển sang xem mã Mermaid gốc.
- **Tóm tắt L0/L1 & theo dõi độ mới:** Xem nhanh danh sách symbol export, chi tiết từng module và đồng bộ hai chiều với thư mục Markdown `.z-wiki/`.
- **Mở ngay trong Antigravity hoặc trình duyệt:** Truy cập qua MCP App (`zbrain_wiki(action="view")`) ở thanh bên / sidebar Antigravity hoặc qua CLI:

```bash
z-plugin wiki init
z-plugin wiki view --serve --open
```

---

## Z-Crew Office (giao diện web)

Daemon z-crew phục vụ một văn phòng isometric tại `http://127.0.0.1:4789/` (chạy `node plugins/z-crew/scripts/cli.mjs serve`, hoặc để MCP server z-crew tự khởi động). Mỗi đồ vật thể hiện trạng thái thật: màn hình sáng là nhiệm vụ đang chạy, thùng hàng trong khu bốc dỡ là nhánh chờ merge, băng chuyền cạnh cửa là merge queue, bàn tròn là nơi team làm chung một nhiệm vụ.

![Z-Crew Office](docs/assets/z-crew-office-demo.png)

- **Thao tác ngay trên sàn:** merge, đưa vào queue hoặc bỏ nhánh; dừng nhiệm vụ; gửi lại kèm góp ý; trả lời quyết định của team (phản biện trước khi làm, tranh luận review, sửa lặp vòng).
- **Quản lý đội:** tuyển, sửa, cho nghỉ agent, đánh thức agent đang cooldown, điểm danh để kiểm tra từng CLI.
- **Theo dõi:** hộp thư có số tin chưa đọc, âm thanh và thông báo desktop (tùy chọn), badge trên favicon, báo cáo tuần dạng PNG.
- **Đội lớn:** chia phòng theo role, zoom và kéo với mini-map, bảng lệnh `Ctrl+K`, phím tắt `J`/`K`/`M`/`D`/`Esc`.

Dashboard cũ vẫn mở được tại `/classic`.

## Z-Crew HQ cho Windows

Chạy `npm run hq:windows` từ thư mục gốc repo để mở Mission Control trong cửa sổ riêng. Dashboard ưu tiên các nhiệm vụ cần quyết định, đang bị chặn, gặp lỗi hoặc chờ duyệt merge. Phần tổng quan hiển thị tiến độ, nhánh đích và thao tác tiếp theo.

Chọn một việc phát sinh trong workflow để xem người phát hiện, người phụ trách và bằng chứng review. Mở tab **Agents** để xem khối lượng công việc hoặc giao nhiệm vụ. Người dùng xác nhận thao tác merge trực tiếp trong HQ.

Xem [hướng dẫn khởi chạy trên Windows](plugins/z-crew/windows/README.md) để biết các yêu cầu, cách lưu trạng thái và tùy chọn khởi chạy.

## 📈 Dashboard theo dõi token (không cần dịch vụ nền)

Xem lượng ngữ cảnh bị chặn, hiệu quả các tool MCP, mức tiêu thụ ngữ cảnh của Antigravity và ZCode, cùng tri thức trong `z-brain` mà không cần dịch vụ chạy nền (`0 MB` RAM khi nghỉ).

**Antigravity MCP App Cockpit (`ui://z-token/panel.html`):**

![Demo z-token Adaptive 3-Column Telemetry Cockpit](docs/assets/z-token-cockpit-demo.jpg)

**Dashboard HTML độc lập (`z-plugin dashboard --open`):**

![Demo z-token Standalone HTML Telemetry Dashboard](docs/assets/z-token-dashboard-demo.jpg)

- **MCP App Cockpit thích ứng 1–3 cột (`ui://z-token/panel.html`):** Tự thu gọn thành 4 tab trong thanh bên hẹp (`<840px`) và mở rộng thành 3 cột khi xem toàn trang, gồm Dual SVG Ring Gauges (Context Fill % & Cache Hit %), đường cong tăng trưởng context theo từng step kèm mốc `COMPACT`/`CACHE MISS`, Step Inspector, Context Diet và Health Alerts.
- **Z-Brain Edit Activity & Tiết kiệm đa lượt:** Thống kê số edit hôm nay, file thay đổi nhiều trong 7 ngày và các edit gần nhất đọc trực tiếp từ SQLite, kết hợp mô phỏng chi phí trên Gemini 4 / Claude với mức cache `0%–95%`.

```bash
# 1. Trong khung chat agent, từ bất kỳ dự án nào:
/z-token dashboard

# 2. CLI toàn cục từ bất kỳ thư mục nào (được install.ps1 liên kết):
z-plugin dashboard --open

# 3. Máy chủ HTTP cục bộ tạm thời (127.0.0.1), tự làm mới /api/metrics (Ctrl+C để dừng):
z-plugin dashboard --serve --open
```

---

## 📊 Kết quả đo lường thực nghiệm

*Đo đạc thực tế trên các dự án phần mềm doanh nghiệp C# (.NET Framework & SDK-style) và TypeScript.*

| Kịch bản kiểm thử | Agent thông thường (Trước) | Có `z-plugin` (Sau) | Lượng token tiết kiệm |
| :--- | ---:| ---:| :---: |
| Đọc 1 file class lớn (đọc cả file) | 38.749 tokens | 1.761 tokens (`outline`) | **95.5%** |
| Tìm 1 symbol khắp repository (`grep -rn`) | 9.218 tokens | 1.698 tokens (`search`) | **81.6%** |
| Đọc log build nhiều warning | 55.783 tokens | 461 tokens (`build`) | **99.2%** |
| Solution .NET Framework 59 dự án qua MSBuild | 27.258 tokens | 2.104 tokens | **92.3%** |
| Truy vết đường gọi hàm đa tầng (`trace_path`) | Mất vài phút mở tay từng file | **0.97 ms** (Bộ nhớ đệm BFS) | **Tức thì** |

---

## 🧭 Execution Harness: Hợp đồng tác vụ & Adapter Cursor

Cổng Stop đánh giá **bằng chứng**, không phải hoạt động. Mỗi chat giữ một hợp đồng nhỏ trong state phiên:

- `contract.scope` — các file đã sửa kể từ lần chứng minh gần nhất.
- `contract.acceptance[]` — lệnh được tính là bằng chứng. Khai báo trong `.zero-token.json` (hoặc `z-plugin harness accept "<cmd>"`); `z-plugin route` / `zmind_route` gợi ý một lệnh từ dấu hiệu dự án (`package.json`, `.sln`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `pom.xml`, Gradle).
- `contract.evidence[]` — các lần chạy pass/fail, chỉ ghi từ output shell đã quan sát hoặc verifier.

Chỉ một lần chạy pass khớp lệnh acceptance mới xóa được dirty files. Lệnh xanh nhưng ngoài danh sách acceptance bị ghi là `UNSCOPED_EVIDENCE` và không mở được Stop.

```json
{ "harness": { "stopGate": { "mode": "enforce", "maxBlocks": 2 }, "acceptance": [{ "id": "tests", "cmd": "npm test" }] } }
```

**Cursor.** `z-plugin init cursor` ghi `.cursor/hooks.json` (khi chọn `z-token`) với sáu hook chạy `plugins/z-token/scripts/cursor-hook.mjs`: `beforeShellExecution`, `beforeReadFile` (chặn file bí mật, `git add -A`, token guard), `afterFileEdit`, `afterShellExecution`, `stop`, `sessionStart`. Lưu ý:

- Cursor không gửi exit code, nên kết quả được đọc từ output (dotnet, jest/vitest, pytest, mocha, node:test, cargo, go, Maven, JUnit/TRX). Output không rõ kết quả là *không kết luận* và cổng vẫn đóng.
- `stop` dùng `followup_message` với `loop_limit: 2`. Chế độ `warn` nhắc đúng một lần cho mỗi đợt sửa; `enforce` chặn tối đa `maxBlocks` lần rồi circuit breaker cho qua.
- Hook là fail-open (không dùng `failClosed`): hook lỗi không làm treo editor. Các pre-hook luôn trả JSON `permission` hợp lệ.
- State theo `conversation_id`, nên nhiều chat song song trong một workspace không chặn lẫn nhau. `z-plugin harness sessions` liệt kê chúng.
- `beforeReadFile` không thấy range nên chỉ chặn được file bí mật, không đánh giá được việc đọc file lớn và không gửi được cảnh báo.

---

## 🧪 Kiểm thử & Bằng chứng thực nghiệm (`R_PROOF`)

Toàn bộ các gói và module đều được kiểm chứng độc lập bởi 41 bộ kiểm thử tự động đạt tiêu chuẩn Level 3+:

```bash
# Kiểm tra cú pháp toàn bộ monorepo
npm run check

# Chạy toàn bộ 44 bộ test (hơn 900 assertions thành công)
npm test

# Chạy đánh giá A/B Execution Harness qua 12 kịch bản (8 kiểu Claude + 4 Cursor; off vs warn vs enforce)
npm run eval:harness

# Đóng gói và kiểm tra ZIP plugin cho Qoder
npm run package:qoder
npm run test:qoder

# Kiểm tra smoke test máy chủ MCP
npm run smoke

# Chạy đo lường benchmark đo token tiết kiệm
npm run bench

# Đo chất lượng truy hồi của z-brain (kèm --report để tạo bench/RETRIEVAL.md)
npm run eval:retrieval

# Đo độ trễ và tỉ lệ không có kết quả trên database thật
npm run eval:retrieval:live
```

---

## 📄 Giấy phép mã nguồn

Dự án được phân phối mã nguồn mở theo giấy phép [MIT License](LICENSE).

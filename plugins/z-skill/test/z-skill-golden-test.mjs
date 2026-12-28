import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSkillCatalog, selectSkills } from '../scripts/lib/skill-router.mjs';

const GOLDEN_FIXTURES = [
  { name: '01 Rust clippy panic', args: { prompt: 'Fix clippy unwrap warning and panic', allowedFiles: ['src/guard.rs'], role: 'bugfix' }, expect: 'rust-zero-panic-clippy' },
  { name: '02 Rust Tokio async lock', args: { prompt: 'Avoid holding std Mutex across await in tokio task', allowedFiles: ['src/worker.rs'] }, expect: 'rust-async-tokio-hygiene' },
  { name: '03 Rust FFI unsafe boundary', args: { prompt: 'Audit unsafe extern C pointer dereference and panic unwind', allowedFiles: ['src/ffi.rs'] }, expect: 'rust-unsafe-ffi-boundaries' },
  { name: '04 Rust Serde evolution', args: { prompt: 'Add backward-compatible field with serde default and tagged enum', allowedFiles: ['src/config.rs'] }, expect: 'rust-serde-schema-evolution' },
  { name: '05 Rust desktop GUI egui', args: { prompt: 'Move blocking fs I/O off egui update frame using mpsc channel', allowedFiles: ['src/ui.rs'] }, expect: 'rust-gui-immediate-retained-perf' },
  { name: '06 .NET WinForms DevExpress', args: { prompt: 'GridControl flickers during BeginUpdate EndUpdate refresh', allowedFiles: ['frmOrder.cs'] }, expect: 'winforms-devexpress-craft' },
  { name: '07 .NET WPF Dispatcher MVVM', args: { prompt: 'Fix ObservableCollection cross-thread crash using Dispatcher', allowedFiles: ['MainWindow.xaml'] }, expect: 'wpf-mvvm-dispatcher-craft' },
  { name: '08 .NET EF Core AsNoTracking', args: { prompt: 'Fix EF Core N+1 query and add AsNoTracking projection', allowedFiles: ['OrderRepo.cs'] }, expect: 'dotnet-efcore-query-hygiene' },
  { name: '09 .NET DI lifetime captive', args: { prompt: 'Fix captive dependency injecting Scoped service into Singleton', allowedFiles: ['Startup.cs'] }, expect: 'dotnet-di-lifetime-hygiene' },
  { name: '10 .NET HttpClient resilience', args: { prompt: 'Replace per-request HttpClient with IHttpClientFactory and backoff jitter', allowedFiles: ['ApiClient.cs'] }, expect: 'dotnet-networking-resilience' },
  { name: '11 .NET AOT trim safety', args: { prompt: 'Fix IL2026 trim warning and reflection serialization for NativeAOT', allowedFiles: ['Program.cs'] }, expect: 'dotnet-aot-trim-safety' },
  { name: '12 ERP ledger idempotency', args: { prompt: 'Use decimal math and idempotency key for double-entry ledger payout', allowedFiles: ['LedgerService.cs'] }, expect: 'erp-ledger-idempotency' },
  { name: '13 MSSQL transaction locking', args: { prompt: 'Remove NOLOCK on inventory and add UPDLOCK ROWLOCK in T-SQL', allowedFiles: ['stock.sql'] }, expect: 'mssql-locking-transactions' },
  { name: '14 PostgreSQL MVCC indexing', args: { prompt: 'Create index CONCURRENTLY with lock_timeout and GIN jsonb', allowedFiles: ['002_idx.sql'] }, expect: 'postgres-mvcc-indexing-locks' },
  { name: '15 SQLite WAL concurrency', args: { prompt: 'Fix SQLITE_BUSY locked error and WAL busy_timeout', allowedFiles: ['store.sql'] }, expect: 'sqlite-concurrency-gotchas' },
  { name: '16 MongoDB aggregation', args: { prompt: 'Optimize MongoDB $match $lookup pipeline and remove large $skip', allowedFiles: ['repo.ts'] }, expect: 'mongodb-aggregation-guardrails' },
  { name: '17 Go concurrency context', args: { prompt: 'Prevent goroutine leak using errgroup and ctx.Done()', allowedFiles: ['worker.go'] }, expect: 'go-concurrency-context-safety' },
  { name: '18 Go HTTP reverse proxy', args: { prompt: 'Drain resp.Body.Close and set ReadHeaderTimeout in reverse proxy', allowedFiles: ['proxy.go'] }, expect: 'go-http-proxy-resilience' },
  { name: '19 Go Windows CLI', args: { prompt: 'Fix atomic write rename sharing violation on Windows Go CLI', allowedFiles: ['cli.go'] }, expect: 'go-cli-crossplatform-windows' },
  { name: '20 Go zero-alloc streaming', args: { prompt: 'Reduce allocs/op using sync.Pool and bufio in benchmark', allowedFiles: ['codec.go'] }, expect: 'go-zero-alloc-io' },
  { name: '21 Flutter frame budget', args: { prompt: 'Eliminate widget rebuild jank using Isolate.run and const trees', allowedFiles: ['home.dart'] }, expect: 'flutter-state-frame-budget' },
  { name: '22 Android Kotlin coroutines', args: { prompt: 'Collect Flow using repeatOnLifecycle and rethrow CancellationException', allowedFiles: ['MainVm.kt'] }, expect: 'android-kotlin-coroutines-lifecycle' },
  { name: '23 Android Camera2 RAW', args: { prompt: 'Fix ImageReader buffer leak and DNG sensor orientation', allowedFiles: ['Camera.kt'] }, expect: 'android-camera2-raw-pipeline' },
  { name: '24 Python OpenCV OCR', args: { prompt: 'Convert BGR to RGB and fix Unicode imread path for OCR', allowedFiles: ['ocr.py'] }, expect: 'python-cv-ocr-pipeline' },
  { name: '25 Python ML GPU memory', args: { prompt: 'Prevent CUDA OOM using torch.inference_mode and batch cap', allowedFiles: ['infer.py'] }, expect: 'python-ml-inference-gpu-memory' },
  { name: '26 Embedded C firmware', args: { prompt: 'Fix ISR volatile flag and malloc inside MCU control loop', allowedFiles: ['motor.c'] }, expect: 'c-embedded-firmware-safety' },
  { name: '27 Color science 3D LUT', args: { prompt: 'Apply tetrahedral 3D LUT in linear float space before sRGB', allowedFiles: ['grade.cpp'] }, expect: 'color-science-lut-raw-pipeline' },
  { name: '28 FFmpeg video pipeline', args: { prompt: 'Transcode h264 yuv420p safely and validate with ffprobe', allowedFiles: ['encode.py'] }, expect: 'ffmpeg-video-pipeline-hygiene' },
  { name: '29 VI accented security/API', args: { prompt: 'Sửa lỗi path traversal và validate API Zod contract trong server Node', allowedFiles: ['api.ts'], role: 'review' }, expect: 'web-api-contract-validation' },
  { name: '30 VI unaccented SQL tune', args: { prompt: 'Toi uu query SQL cham bi table scan thieu index', allowedFiles: ['q.sql'] }, expect: 'sql-query-plan-indexing' },
];

test('30-prompt golden benchmark passes 100% accuracy with warm p99 < 15ms', () => {
  const catalog = loadSkillCatalog();
  // Warm up once
  selectSkills({ prompt: 'warmup deadlock', role: 'bugfix', catalog, useYield: false });

  const latencies = [];
  for (const fx of GOLDEN_FIXTURES) {
    const res = selectSkills({ ...fx.args, catalog, maxSkills: 3, maxTokens: 550, useYield: false });
    latencies.push(res.latencyMs);
    const ids = res.selected.map((s) => s.id);
    assert.ok(ids.includes(fx.expect), `${fx.name}: expected '${fx.expect}' in [${ids.join(', ')}]`);
    assert.ok(res.totalTokens <= 550, `${fx.name}: exceeded token budget (${res.totalTokens})`);
  }

  latencies.sort((a, b) => a - b);
  const p50 = latencies[Math.floor(latencies.length * 0.5)];
  const p99 = latencies[Math.min(latencies.length - 1, Math.ceil(latencies.length * 0.99) - 1)];
  assert.ok(p99 < 15, `Warm p99 latency too high: ${p99}ms (p50=${p50}ms)`);
});

test('negation guard suppresses negated keywords in EN and VI', () => {
  const catalog = loadSkillCatalog();
  const enRes = selectSkills({
    prompt: 'Build lightweight Node ESM HTTP server without docker or dockerfile container',
    allowedFiles: ['server.mjs'],
    catalog,
    maxSkills: 3,
    maxTokens: 550,
    useYield: false,
  });
  assert.ok(!enRes.selected.some((s) => s.id === 'docker-multistage-minimal-image'),
    `Negated docker keyword should not trigger docker skill: [${enRes.selected.map((s) => s.id).join(', ')}]`);

  const viRes = selectSkills({
    prompt: 'Viet server HTTP khong dung docker',
    allowedFiles: ['server.mjs'],
    catalog,
    maxSkills: 3,
    maxTokens: 550,
    useYield: false,
  });
  assert.ok(!viRes.selected.some((s) => s.id === 'docker-multistage-minimal-image'),
    `VI negated docker keyword should not trigger docker skill: [${viRes.selected.map((s) => s.id).join(', ')}]`);
});

test('slim-card fallback equips complementary skill under tight token budget', () => {
  const catalog = loadSkillCatalog();
  const res = selectSkills({
    prompt: 'Fix SQL Server deadlock and EF Core AsNoTracking N+1 query plan timeout',
    allowedFiles: ['OrderService.cs', 'update.sql'],
    role: 'bugfix',
    catalog,
    maxSkills: 3,
    maxTokens: 320,
    useYield: false,
  });
  assert.ok(res.totalTokens <= 320, `Exceeded tight budget: ${res.totalTokens}`);
  assert.ok(res.selected.length >= 2, `Expected slim-card fallback to fit >=2 skills within 320 tok, got ${res.selected.length}`);
  assert.ok(res.selected.some((s) => s.reasons.includes('slim-card')) || res.briefMarkdown.includes('· slim)'),
    'Expected slim-card reason on tight budget');
});

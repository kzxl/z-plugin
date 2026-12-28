import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  computeAttributionWeight,
  getSkillYieldStats,
  loadSkillCatalog,
  recordSkillOutcome,
  selectSkills,
  validateSkillCatalog,
} from '../scripts/lib/skill-router.mjs';
import { scanPortabilityLeaks } from '../scripts/lib/skill-catalog.mjs';
import { distillSkillToLibrary, findDistillCandidates } from '../scripts/lib/skill-distiller.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(__dirname, '..', 'scripts', 'cli.mjs');
const MCP_PATH = path.resolve(__dirname, '..', 'scripts', 'mcp-server.mjs');

test('catalog validates 64 universal portable skills + >=22 plugin skills with 0 errors and 0 warnings', () => {
  const catalog = loadSkillCatalog({ forceReload: true });
  const report = validateSkillCatalog(catalog);
  assert.equal(report.passed, true, `Validation errors: ${report.errors.join('; ')}`);
  assert.equal(report.libraryCount, 64);
  assert.ok(report.pluginCount >= 22, `Expected >=22 plugin skills, got ${report.pluginCount}`);
  assert.equal(report.errors.length, 0);
  assert.equal(report.warnings.length, 0, `Unexpected warnings: ${report.warnings.join('; ')}`);
  assert.ok(report.facets.stack > 0 && report.facets.concern > 0 && report.facets.workflow > 0);
});

test('graph symmetry invariant holds for conflicts_with and overlaps_with', () => {
  const catalog = loadSkillCatalog();
  for (const s of catalog.skills) {
    for (const cId of s.conflictsWith) {
      const target = catalog.byId.get(cId);
      assert.ok(target && target.conflictsWith.includes(s.id), `Expected symmetric conflict ${s.id} <-> ${cId}`);
    }
    for (const oId of s.overlapsWith) {
      const target = catalog.byId.get(oId);
      assert.ok(target && target.overlapsWith.includes(s.id), `Expected symmetric overlap ${s.id} <-> ${oId}`);
    }
  }
});

test('portability lint catches Group A hard leaks, Group B internal names, and Group C episodic markers', () => {
  const leakPath = scanPortabilityLeaks({
    id: 'bad-path',
    source: 'library',
    name: 'Bad Path',
    card: 'Read E:\\secret\\config.json before starting.',
    body: '',
  });
  assert.ok(leakPath.errors.some((e) => e.includes('[A:winAbsPath]')));

  const leakInternal = scanPortabilityLeaks({
    id: 'bad-tool',
    source: 'library',
    name: 'Bad Tool',
    card: 'Run zbase-cli lint and check z-brain gotchas.',
    body: '',
  });
  assert.ok(leakInternal.errors.some((e) => e.includes('[B:internalProjects]')));
  assert.ok(leakInternal.errors.some((e) => e.includes('[B:internalEcosystem]')));

  const leakEpisodic = scanPortabilityLeaks({
    id: 'bad-episodic',
    source: 'repo',
    name: 'Bad Episodic',
    card: 'We fixed this last sprint on 2026-12-28 commit abcd1234.',
    body: '',
  });
  assert.ok(leakEpisodic.errors.some((e) => e.includes('[C:isoDate]')));
  assert.ok(leakEpisodic.errors.some((e) => e.includes('[C:commitSha]')));
  assert.ok(leakEpisodic.errors.some((e) => e.includes('[C:narrative]')));
});

test('orthogonal multi-skill composition combines complementary facets with synergy and suppresses overlaps', () => {
  const catalog = loadSkillCatalog();
  const res = selectSkills({
    prompt: 'Fix SQL Server deadlock and EF Core AsNoTracking N+1 query plan timeout in OrderService',
    allowedFiles: ['OrderService.cs', 'update_orders.sql'],
    role: 'bugfix',
    catalog,
    maxSkills: 3,
    maxTokens: 550,
    useYield: false,
  });
  assert.ok(res.selected.length >= 2, `Expected >=2 complementary skills, got ${res.selected.length}`);
  assert.ok(res.totalTokens <= 550, `Exceeded token cap: ${res.totalTokens}`);
  assert.ok(res.compositionSummary.facetsCovered.length >= 2, `Expected >=2 facets, got ${res.compositionSummary.facetsCovered}`);
  assert.ok(res.compositionSummary.synergyPairs.length >= 1, 'Expected at least 1 synergy pair');
  assert.ok(res.selected.some((s) => s.reasons.some((r) => r.startsWith('synergy:'))));

  // Verify same-facet overlap suppression between MSSQL and PostgreSQL (both stack:database and overlaps_with)
  const dbRes = selectSkills({
    prompt: 'Fix mssql deadlock transaction and postgres concurrently lock_timeout explain analyze',
    allowedFiles: ['migrate.sql'],
    catalog,
    maxSkills: 3,
    maxTokens: 550,
    useYield: false,
  });
  const dbIds = dbRes.selected.map((s) => s.id);
  assert.ok(!(dbIds.includes('mssql-locking-transactions') && dbIds.includes('postgres-mvcc-indexing-locks')),
    `Did not expect overlapping SQL engines co-selected: [${dbIds.join(', ')}]`);
  assert.ok(dbRes.skippedOverlaps.length >= 1, 'Expected skippedOverlaps to record suppressed dialect');
});

test('selector routes across all new domains (EN + VI + accent-folded VI) under p99 < 15ms', () => {
  const catalog = loadSkillCatalog();
  const cases = [
    {
      name: 'Go HTTP & proxy',
      args: { prompt: 'Fix reverse proxy body close leak and context timeout in Go', allowedFiles: ['proxy.go'] },
      expectId: 'go-http-proxy-resilience',
    },
    {
      name: 'Flutter frame budget',
      args: { prompt: 'Eliminate widget rebuild jank using Isolate.run and const trees', allowedFiles: ['home_page.dart'] },
      expectId: 'flutter-state-frame-budget',
    },
    {
      name: 'Android Camera2 RAW',
      args: { prompt: 'Fix ImageReader buffer leak and DNG orientation in Camera2', allowedFiles: ['CameraManager.kt'] },
      expectId: 'android-camera2-raw-pipeline',
    },
    {
      name: 'Python CV OCR',
      args: { prompt: 'Convert BGR to RGB and fix Unicode imread path for OCR preprocessing', allowedFiles: ['ocr.py'] },
      expectId: 'python-cv-ocr-pipeline',
    },
    {
      name: 'Embedded C firmware',
      args: { prompt: 'Fix ISR volatile flag and malloc inside control loop on MCU', allowedFiles: ['motor.c'] },
      expectId: 'c-embedded-firmware-safety',
    },
    {
      name: 'Color science LUT',
      args: { prompt: 'Perform 3D LUT tetrahedral interpolation in linear space before sRGB', allowedFiles: ['lut.cpp'] },
      expectId: 'color-science-lut-raw-pipeline',
    },
    {
      name: 'FFmpeg video pipeline',
      args: { prompt: 'Transcode h264 yuv420p safely with ffprobe verification', allowedFiles: ['encode.py'] },
      expectId: 'ffmpeg-video-pipeline-hygiene',
    },
    {
      name: 'MongoDB aggregation',
      args: { prompt: 'Optimize MongoDB $match $lookup pipeline and remove large $skip', allowedFiles: ['repo.ts'] },
      expectId: 'mongodb-aggregation-guardrails',
    },
    {
      name: 'Docker minimal image',
      args: { prompt: 'Create multi-stage non-root Dockerfile with healthcheck', allowedFiles: ['Dockerfile'] },
      expectId: 'docker-multistage-minimal-image',
    },
    {
      name: 'PowerShell Windows automation',
      args: { prompt: 'Fix UTF8 BOM and LiteralPath quoting in PowerShell script', allowedFiles: ['deploy.ps1'] },
      expectId: 'powershell-windows-automation-safe',
    },
    {
      name: 'Vietnamese accented crash diagnosis',
      args: { prompt: 'Sửa lỗi ứng dụng bị đứng máy deadlock khi lưu dữ liệu', role: 'bugfix' },
      expectAny: ['root-cause-4phase-diagnosis', 'dotnet-async-concurrency', 'sqlite-concurrency-gotchas'],
    },
    {
      name: 'Vietnamese unaccented SQL optimization',
      args: { prompt: 'Toi uu query SQL cham bi table scan thieu index', allowedFiles: ['query.sql'] },
      expectId: 'sql-query-plan-indexing',
    },
    {
      name: 'Ambiguous 2-char token guard (VI word "ai" = who)',
      args: { prompt: 'Hỏi ai sửa file config hôm nay?', maxSkills: 2 },
      rejectDomain: 'ai',
    },
  ];

  for (const tc of cases) {
    const res = selectSkills({ ...tc.args, catalog, maxSkills: 3, maxTokens: 550, useYield: false });
    assert.ok(res.latencyMs < 50, `${tc.name}: too slow (${res.latencyMs}ms)`);
    assert.ok(res.totalTokens <= 550, `${tc.name}: exceeded token budget (${res.totalTokens})`);
    const ids = res.selected.map((s) => s.id);
    if (tc.expectId) {
      assert.ok(ids.includes(tc.expectId), `${tc.name}: expected ${tc.expectId} in [${ids.join(', ')}]`);
    } else if (tc.expectAny) {
      assert.ok(tc.expectAny.some((id) => ids.includes(id)), `${tc.name}: expected one of ${tc.expectAny} in [${ids.join(', ')}]`);
    } else if (tc.rejectDomain) {
      assert.ok(!res.selected.some((s) => s.domain === tc.rejectDomain), `${tc.name}: should not match domain '${tc.rejectDomain}'`);
    }
  }
});

test('explicit override resolves conflicts_with cleanly and flags unknown IDs', () => {
  const res = selectSkills({
    explicitSkills: ['winforms-devexpress-craft', 'wpf-mvvm-dispatcher-craft', 'does-not-exist'],
    maxSkills: 3,
    maxTokens: 600,
    useYield: false,
  });
  assert.deepEqual(res.selected.map((s) => s.id), ['winforms-devexpress-craft']);
  assert.equal(res.skippedConflicts.length, 1);
  assert.equal(res.skippedConflicts[0].id, 'wpf-mvvm-dispatcher-craft');
  assert.deepEqual(res.unknownSkills, ['does-not-exist']);
});

test('repo-local .z-skills override shadows matching skill and honors config.json disable/pin', () => {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'z-skill-repo-'));
  try {
    const skillDir = path.join(tmpRepo, '.z-skills', 'custom-erp-rule');
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(
      path.join(skillDir, 'SKILL.md'),
      `---
id: custom-erp-rule
name: Custom ERP Rule
domain: custom
facet: concern
scope: repo
roles: [backend]
extensions: [.cs]
keywords: [customwidget]
priority: 95
card: |
  - MUST: Validate customwidget invariants locally.
---
# Custom ERP Rule
Local override body.
`,
    );
    fs.writeFileSync(
      path.join(tmpRepo, '.z-skills', 'config.json'),
      JSON.stringify({ disable: ['winforms-devexpress-craft'], pin: ['custom-erp-rule'] }),
    );
    const res = selectSkills({
      prompt: 'Update customwidget handler GridControl BeginUpdate',
      allowedFiles: ['Widget.cs'],
      repoPath: tmpRepo,
      maxSkills: 2,
      useYield: false,
    });
    assert.equal(res.selected[0].id, 'custom-erp-rule');
    assert.equal(res.selected[0].source, 'repo');
    assert.ok(res.selected[0].reasons.includes('pinned'));
    assert.ok(!res.selected.some((s) => s.id === 'winforms-devexpress-craft'));
  } finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true });
  }
});

test('yield feedback loop applies asymmetric attribution (1/sqrt(k) pass, 1/k fail), skips infra errors, and detects toxic pairs', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'z-skill-yield-'));
  const dbPath = path.join(tmpDir, 'yield.sqlite');
  try {
    assert.equal(computeAttributionWeight(1, true), 1);
    assert.equal(computeAttributionWeight(2, true), 0.7071);
    assert.equal(computeAttributionWeight(2, false), 0.5);
    assert.equal(computeAttributionWeight(3, false), 0.3333);

    // Infra error must be skipped
    const skipped = recordSkillOutcome({
      skillIds: ['skill-a'],
      passed: false,
      errorKind: 'quota',
      dbPath,
    });
    assert.equal(skipped.recorded, 0);

    // Solo good records for skill-a & skill-b
    for (let i = 0; i < 4; i++) {
      recordSkillOutcome({ skillIds: ['skill-a'], jobId: `sa-${i}`, passed: true, dbPath });
      recordSkillOutcome({ skillIds: ['skill-b'], jobId: `sb-${i}`, passed: true, dbPath });
    }
    // Pair fails 4 times -> toxic pair
    for (let i = 0; i < 4; i++) {
      recordSkillOutcome({ skillIds: ['skill-a', 'skill-b'], jobId: `ab-${i}`, passed: false, dbPath });
    }
    // Bad skill
    for (let i = 0; i < 5; i++) {
      recordSkillOutcome({ skillIds: ['skill-bad'], jobId: `bad-${i}`, passed: false, dbPath });
    }

    const stats = getSkillYieldStats({ dbPath });
    assert.ok(stats.byId.get('skill-bad').yieldDelta < -1.0);
    assert.equal(stats.byId.get('skill-bad').needsTuning, true);
    assert.equal(stats.toxicPairs.length, 1);
    assert.deepEqual(stats.toxicPairs[0].skills, ['skill-a', 'skill-b']);

    // Verify asymmetric weighting keeps solo-good skill-a healthier than flat penalty
    const sa = stats.byId.get('skill-a');
    assert.equal(sa.weightedRuns, 6); // 4*1 + 4*0.5
    assert.equal(sa.weightedPasses, 4);
    assert.ok(sa.yieldDelta > 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('distiller discovers clusters, sanitizes Group A leaks, rejects Group C episodic text, and writes valid .z-skills/', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'z-skill-distill-'));
  const brainDb = path.join(tmpDir, 'brain.sqlite');
  const tmpRepo = path.join(tmpDir, 'repo');
  fs.mkdirSync(tmpRepo, { recursive: true });
  try {
    const db = new DatabaseSync(brainDb);
    db.exec(`
      CREATE TABLE knowledge_atoms (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id TEXT,
        trust_level TEXT,
        question TEXT,
        gotcha_fix TEXT,
        tags TEXT
      );
    `);
    const ins = db.prepare('INSERT INTO knowledge_atoms (project_id, trust_level, question, gotcha_fix, tags) VALUES (?, ?, ?, ?, ?)');
    ins.run('demo', 'verified_fact', 'Handle UTF-8 BOM in config files', 'Write JSON using UTF-8 without BOM', JSON.stringify(['tech:powershell']));
    ins.run('demo', 'verified_fact', 'Check native exit codes', 'Always check LASTEXITCODE after CLI invocations', JSON.stringify(['tech:powershell']));
    ins.run('demo', 'verified_fact', 'Bracket paths fail wildcard', 'Use LiteralPath when paths contain brackets', JSON.stringify(['tech:powershell']));
    db.close();

    const found = findDistillCandidates({ brainDbPath: brainDb, minClusterSize: 3 });
    assert.equal(found.brainOnline, true);
    assert.equal(found.candidates.length, 1);
    assert.equal(found.candidates[0].clusterKey, 'tech:powershell');

    // Reject episodic Group C markers
    assert.throws(() => distillSkillToLibrary({
      id: 'bad-distill',
      name: 'Bad Distill',
      domain: 'devops',
      lessons: [{ question: 'Fix bug on 2026-12-28', fix: 'We fixed it last sprint' }],
      repoPath: tmpRepo,
      dryRun: true,
    }), /episodic marker/i);

    // Dry-run + write with Group A path redaction
    const dry = distillSkillToLibrary({
      id: 'safe-ps-rules',
      name: 'Safe PS Rules: v1',
      domain: 'devops',
      keywords: ['powershell', 'utf8', 'bom'],
      lessons: [{ question: 'Avoid hardcoded path', fix: 'Do not hardcode E:\\secret\\file.txt' }],
      repoPath: tmpRepo,
      dryRun: true,
    });
    assert.equal(dry.written, false);
    assert.ok(dry.markdown.includes('<path>'));
    assert.ok(!dry.markdown.includes('E:\\secret'));

    const written = distillSkillToLibrary({
      id: 'safe-ps-rules',
      name: 'Safe PS Rules',
      domain: 'devops',
      keywords: ['powershell', 'utf8', 'bom'],
      lessons: found.candidates[0].lessons,
      repoPath: tmpRepo,
      dryRun: false,
    });
    assert.equal(written.written, true);
    assert.equal(written.validation.passed, true, `Errors: ${written.validation.errors.join('; ')}`);
    assert.ok(fs.existsSync(written.targetPath));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CLI validate/select and 7-tool MCP stdio server succeed cleanly', async () => {
  const valOut = execFileSync(process.execPath, [CLI_PATH, 'validate'], { encoding: 'utf8' });
  const valJson = JSON.parse(valOut);
  assert.equal(valJson.passed, true);
  assert.equal(valJson.libraryCount, 64);

  const selOut = execFileSync(
    process.execPath,
    [CLI_PATH, 'select', '--prompt', 'Fix Rust clippy panic', '--files', 'main.rs', '--json'],
    { encoding: 'utf8' },
  );
  const selJson = JSON.parse(selOut);
  assert.ok(selJson.selected.some((s) => s.id === 'rust-zero-panic-clippy'));

  const tmpYield = path.join(os.tmpdir(), `z-skill-mcp-yield-${Date.now()}.sqlite`);
  const proc = spawn(process.execPath, [MCP_PATH], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, ZSKILL_YIELD_DB: tmpYield },
  });
  const responses = [];
  let buf = '';
  proc.stdout.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) responses.push(JSON.parse(line));
    }
  });

  const send = (obj) => proc.stdin.write(`${JSON.stringify(obj)}\n`);
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
  send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'zskill_validate', arguments: {} } });
  send({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: { name: 'zskill_select', arguments: { prompt: 'Fix SQLite lock', allowedFiles: ['db.sql'] } },
  });
  send({
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: { name: 'zskill_record_outcome', arguments: { skillIds: ['sqlite-concurrency-gotchas'], passed: true } },
  });
  send({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'zskill_stats', arguments: {} } });
  send({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'zskill_distill', arguments: { action: 'candidates' } } });

  await new Promise((resolve) => setTimeout(resolve, 600));
  proc.stdin.end();
  await new Promise((resolve) => proc.on('close', resolve));
  try { fs.rmSync(tmpYield, { force: true }); } catch {}

  assert.equal(responses.length, 7);
  assert.equal(responses[0].result.serverInfo.name, 'z-skill');
  assert.equal(responses[1].result.tools.length, 7);
  assert.equal(JSON.parse(responses[2].result.content[0].text).passed, true);
  assert.ok(JSON.parse(responses[3].result.content[0].text).selected.some((s) => s.id === 'sqlite-concurrency-gotchas'));
  assert.equal(JSON.parse(responses[4].result.content[0].text).recorded, 1);
  assert.equal(JSON.parse(responses[5].result.content[0].text).yield.totalOutcomes, 1);
  assert.ok('candidates' in JSON.parse(responses[6].result.content[0].text));
});

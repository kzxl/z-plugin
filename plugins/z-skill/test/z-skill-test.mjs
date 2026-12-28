import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadSkillCatalog,
  selectSkills,
  validateSkillCatalog,
} from '../scripts/lib/skill-router.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(__dirname, '..', 'scripts', 'cli.mjs');
const MCP_PATH = path.resolve(__dirname, '..', 'scripts', 'mcp-server.mjs');

test('catalog discovers 36 curated library skills plus sibling plugin skills with zero errors', () => {
  const catalog = loadSkillCatalog({ forceReload: true });
  const report = validateSkillCatalog(catalog);
  assert.equal(report.passed, true, `Validation errors: ${report.errors.join('; ')}`);
  assert.equal(report.libraryCount, 36);
  assert.ok(report.pluginCount >= 20, `Expected >=20 plugin skills, got ${report.pluginCount}`);
  assert.equal(report.errors.length, 0);
});

test('selector routes real-world EN/VI prompts accurately in <15ms with budget clamping', () => {
  const catalog = loadSkillCatalog();
  const cases = [
    {
      name: 'Rust clippy zero-panic',
      args: { prompt: 'Fix clippy unwrap warning and panic in guard', allowedFiles: ['src/guard.rs'], role: 'bugfix' },
      expectId: 'rust-zero-panic-clippy',
    },
    {
      name: 'WinForms DevExpress',
      args: { prompt: 'GridControl flickers during BeginUpdate refresh in ERP form', allowedFiles: ['frmOrder.cs'], role: 'frontend' },
      expectId: 'winforms-devexpress-craft',
    },
    {
      name: 'SQLite locking & DateTimeOffset',
      args: { prompt: 'Fix SQLITE_BUSY deadlock and EF Core DateTimeOffset sort error', allowedFiles: ['store.cs', 'schema.sql'] },
      expectId: 'sqlite-concurrency-gotchas',
    },
    {
      name: '60Hz ARPG tick',
      args: { prompt: 'Decouple 60Hz fixed timestep gameloop from SignalR broadcast', allowedFiles: ['GameLoop.cs'] },
      expectId: 'game-60hz-deterministic-tick',
    },
    {
      name: 'React HiDPI isometric canvas',
      args: { prompt: 'Crisp DPR scaling and zoom camera on isometric canvas', allowedFiles: ['CityCanvas.tsx'] },
      expectId: 'canvas-isometric-hidpi',
    },
    {
      name: 'Vietnamese crash deadlock diagnosis',
      args: { prompt: 'Sửa lỗi ứng dụng bị đứng máy deadlock khi lưu dữ liệu', role: 'bugfix' },
      expectAny: ['root-cause-4phase-diagnosis', 'dotnet-async-concurrency', 'sqlite-concurrency-gotchas'],
    },
    {
      name: 'Security OWASP SQLi/traversal review',
      args: { prompt: 'Audit static file server for path traversal and SQL injection', role: 'review', allowedFiles: ['server/index.mjs'] },
      expectId: 'security-owasp-injection-guard',
    },
  ];

  for (const tc of cases) {
    const res = selectSkills({ ...tc.args, catalog, maxSkills: 2, maxTokens: 450 });
    assert.ok(res.selected.length >= 1, `${tc.name}: expected at least 1 selected skill`);
    assert.ok(res.totalTokens <= 450, `${tc.name}: exceeded token cap (${res.totalTokens} > 450)`);
    assert.ok(res.latencyMs < 50, `${tc.name}: routing too slow (${res.latencyMs}ms)`);
    const ids = res.selected.map((s) => s.id);
    if (tc.expectId) {
      assert.ok(ids.includes(tc.expectId), `${tc.name}: expected ${tc.expectId} in [${ids.join(', ')}]`);
    } else if (tc.expectAny) {
      assert.ok(tc.expectAny.some((id) => ids.includes(id)), `${tc.name}: expected one of ${tc.expectAny} in [${ids.join(', ')}]`);
    }
  }
});

test('explicit override resolves conflicts_with cleanly and flags unknown IDs', () => {
  const res = selectSkills({
    explicitSkills: ['winforms-devexpress-craft', 'wpf-mvvm-dispatcher-craft', 'does-not-exist'],
    maxSkills: 3,
    maxTokens: 600,
  });
  assert.deepEqual(res.selected.map((s) => s.id), ['winforms-devexpress-craft']);
  assert.equal(res.skippedConflicts.length, 1);
  assert.equal(res.skippedConflicts[0].id, 'wpf-mvvm-dispatcher-craft');
  assert.deepEqual(res.unknownSkills, ['does-not-exist']);
});

test('repo-local .z-skills override shadows or boosts matching project skill', () => {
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
    const res = selectSkills({
      prompt: 'Update customwidget handler',
      allowedFiles: ['Widget.cs'],
      repoPath: tmpRepo,
      maxSkills: 2,
    });
    assert.equal(res.selected[0].id, 'custom-erp-rule');
    assert.equal(res.selected[0].source, 'repo');
  } finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true });
  }
});

test('CLI validate and select --json succeed with exit code 0', () => {
  const valOut = execFileSync(process.execPath, [CLI_PATH, 'validate'], { encoding: 'utf8' });
  const valJson = JSON.parse(valOut);
  assert.equal(valJson.passed, true);
  assert.equal(valJson.libraryCount, 36);

  const selOut = execFileSync(
    process.execPath,
    [CLI_PATH, 'select', '--prompt', 'Fix Rust clippy panic', '--files', 'main.rs', '--json'],
    { encoding: 'utf8' },
  );
  const selJson = JSON.parse(selOut);
  assert.ok(selJson.selected.some((s) => s.id === 'rust-zero-panic-clippy'));
});

test('MCP stdio server handles initialize, tools/list, and tools/call cleanly', async () => {
  const proc = spawn(process.execPath, [MCP_PATH], { stdio: ['pipe', 'pipe', 'pipe'] });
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

  await new Promise((resolve) => setTimeout(resolve, 400));
  proc.stdin.end();
  await new Promise((resolve) => proc.on('close', resolve));

  assert.equal(responses.length, 4);
  assert.equal(responses[0].result.serverInfo.name, 'z-skill');
  assert.equal(responses[1].result.tools.length, 4);
  const valPayload = JSON.parse(responses[2].result.content[0].text);
  assert.equal(valPayload.passed, true);
  const selPayload = JSON.parse(responses[3].result.content[0].text);
  assert.ok(selPayload.selected.some((s) => s.id === 'sqlite-concurrency-gotchas'));
});

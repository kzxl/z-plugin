// Test suite for Option A Repo Wiki (z-token repo_map + z-brain wiki FTS5 + stale guard + .z-wiki sync + interactive viewer)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

function ok(cond, msg) {
  if (!cond) {
    console.error('FAIL:', msg);
    process.exit(1);
  }
  console.log('  ok  ', msg);
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zplugin-wiki-test-'));
const repoDir = path.join(tmpRoot, 'sample-repo');
const dbPath = path.join(tmpRoot, 'data', 'brain.sqlite');
process.env.ZBRAIN_DB_PATH = dbPath;
process.env.ZBRAIN_SPOOL_DIR = path.join(tmpRoot, 'spool');
process.env.ZBRAIN_OBSERVER = '0';

// Create multi-module fixture (JS/ESM + C#)
fs.mkdirSync(path.join(repoDir, 'src', 'shared'), { recursive: true });
fs.mkdirSync(path.join(repoDir, 'src', 'auth'), { recursive: true });
fs.mkdirSync(path.join(repoDir, 'src', 'orders'), { recursive: true });
fs.mkdirSync(path.join(repoDir, 'backend'), { recursive: true });

fs.writeFileSync(path.join(repoDir, 'src', 'shared', 'logger.mjs'), [
  'export function logEvent(tag, msg) {',
  '  return `[${tag}] ${msg}`;',
  '}',
  'export function formatCurrency(amount) {',
  '  return Number(amount || 0).toFixed(2);',
  '}',
].join('\n'));

fs.writeFileSync(path.join(repoDir, 'src', 'auth', 'session.mjs'), [
  'import { logEvent } from "../shared/logger.mjs";',
  'export function verifyToken(token) {',
  '  logEvent("auth", "verify");',
  '  return Boolean(token && token.length > 3);',
  '}',
].join('\n'));

fs.writeFileSync(path.join(repoDir, 'src', 'orders', 'index.mjs'), [
  'import { verifyToken } from "../auth/session.mjs";',
  'import { formatCurrency, logEvent } from "../shared/logger.mjs";',
  'export function submitOrder(token, amount) {',
  '  if (!verifyToken(token)) throw new Error("unauthorized");',
  '  logEvent("orders", "submit");',
  '  return formatCurrency(amount);',
  '}',
].join('\n'));

fs.writeFileSync(path.join(repoDir, 'backend', 'OrderDomain.cs'), [
  'namespace Sample.Backend {',
  '  public class OrderRecord {',
  '    public int Id { get; set; }',
  '    public string CalculateSummary() { return "Order#" + Id; }',
  '  }',
  '}',
].join('\n'));

const { buildRepoMap, generateMermaidGraph, formatRepoMapL0 } = await import('../plugins/z-token/scripts/lib/repo-map.mjs');
const { getDb, closeDb, getWikiPage, listWikiPages, searchWikiPages, getWikiStats, getWikiMeta, listWikiAudit } = await import('../plugins/z-brain/scripts/lib/db.mjs');
const { recordEdit } = await import('../plugins/z-brain/scripts/lib/edit-observer.mjs');
const { initWiki, checkWikiStale, upsertWikiSemantic, syncWikiMarkdown, getWikiL0Map, getWikiPageView, collectWikiViewerData } = await import('../plugins/z-brain/scripts/lib/wiki.mjs');
const { renderWikiViewerHtml, writeWikiViewer, startWikiViewerServer } = await import('../plugins/z-brain/scripts/lib/wiki-viewer.mjs');

try {
  // ------------------------------------------------------------------ 1. z-token repo-map
  console.log('z-token: deterministic repo_map & Mermaid');
  const map1 = buildRepoMap(repoDir);
  ok(map1.stats.totalModules >= 4, `detected >=4 modules (got ${map1.stats.totalModules})`);
  const modIds = map1.modules.map((m) => m.id);
  ok(modIds.includes('src/orders') && modIds.includes('src/auth') && modIds.includes('src/shared') && modIds.includes('backend'),
    'grouped monorepo/src domains cleanly');
  const ordersMod = map1.modules.find((m) => m.id === 'src/orders');
  ok(ordersMod.entryPoints.includes('src/orders/index.mjs'), 'detected entrypoint src/orders/index.mjs');
  ok(map1.edges.some((e) => e.from === 'src/orders' && e.to === 'src/auth'), 'captured src/orders -> src/auth edge');
  ok(map1.edges.some((e) => e.from === 'src/orders' && e.to === 'src/shared'), 'captured src/orders -> src/shared edge');
  ok(map1.edges.some((e) => e.from === 'src/auth' && e.to === 'src/shared'), 'captured src/auth -> src/shared edge');
  ok(map1.mermaid.includes('flowchart LR') && map1.mermaid.includes('["src/orders'), 'generated quoted Mermaid flowchart');
  ok(map1.mermaid.includes('subgraph m_sg_src'), 'grouped src/* modules into Mermaid subgraph');

  // Touch mtime without modifying content -> fingerprint must remain identical
  const loggerPath = path.join(repoDir, 'src', 'shared', 'logger.mjs');
  const future = new Date(Date.now() + 60_000);
  fs.utimesSync(loggerPath, future, future);
  const map2 = buildRepoMap(repoDir);
  const shared1 = map1.modules.find((m) => m.id === 'src/shared');
  const shared2 = map2.modules.find((m) => m.id === 'src/shared');
  ok(shared1.fingerprint === shared2.fingerprint, 'fingerprint ignores mtime-only touch');

  const l0MapText = formatRepoMapL0(map1, { budgetChars: 650, includeMermaid: false });
  ok(l0MapText.length <= 650, `formatRepoMapL0 respects budgetChars (${l0MapText.length} <= 650)`);

  // ------------------------------------------------------------------ 2. z-brain wiki init, FTS5, semantic preserve
  console.log('z-brain: wiki init, FTS5 search & semantic preservation');
  const db = getDb(dbPath);
  const initRes = await initWiki(db, repoDir);
  ok(initRes.totalPages >= 5, `initWiki created overview + modules (got ${initRes.totalPages})`);
  ok(fs.existsSync(path.join(repoDir, '.z-wiki', 'index.md')), 'exported .z-wiki/index.md');
  ok(fs.existsSync(path.join(repoDir, '.z-wiki', 'modules', 'src--orders.md')), 'exported .z-wiki/modules/src--orders.md');
  ok(fs.existsSync(path.join(repoDir, '.z-wiki', 'cards', 'card--tech-stack.md')), 'exported .z-wiki/cards/card--tech-stack.md');

  const ftsHits = searchWikiPages(db, { query: 'submitOrder', workspace: repoDir });
  ok(ftsHits.some((h) => h.slug === 'src/orders'), 'wiki_fts finds module by exported symbol');

  const updated = upsertWikiSemantic(db, repoDir, {
    slug: 'src/orders',
    summary_l0: 'Handles authenticated order submission and currency formatting.',
    content_l1: '## Responsibilities\nValidates caller token via `src/auth` before logging and formatting total.',
    updated_by: 'agent',
  });
  ok(updated.updated_by === 'agent' && updated.stale === false, 'upsertWikiSemantic sets updated_by=agent and clears stale');
  const audits = listWikiAudit(db, repoDir);
  ok(audits.some((a) => a.operation === 'init') && audits.some((a) => a.operation === 'update'), 'wiki_audit records init and update');

  // Re-running initWiki must preserve agent prose while keeping fresh if content unchanged
  await initWiki(db, repoDir);
  const afterReinit = getWikiPage(db, repoDir, 'src/orders');
  ok(afterReinit.summary_l0.includes('authenticated order submission'), 'initWiki preserves agent summary_l0');
  ok(afterReinit.updated_by === 'agent' && afterReinit.stale === false, 'reinit keeps agent page fresh when code unchanged');

  // ------------------------------------------------------------------ 3. Automatic Stale Guard (edit-observer + checkWikiStale)
  console.log('z-brain: automatic edit-observer & content stale guard');
  const sessionPath = path.join(repoDir, 'src', 'auth', 'session.mjs');
  fs.writeFileSync(sessionPath, `${fs.readFileSync(sessionPath, 'utf8')}\nexport function logout() { return true; }\n`);
  const recRes = recordEdit(db, {
    cwd: repoDir,
    filePath: 'src/auth/session.mjs',
    tool: 'edit_file',
    edits: [],
    sessionId: 'wiki-test-sess',
  });
  ok(recRes.path === 'src/auth/session.mjs', 'edit-observer recorded edit to src/auth/session.mjs');
  const authPage = getWikiPage(db, repoDir, 'src/auth');
  ok(authPage.stale === true, 'edit-observer automatically flagged src/auth wiki page stale');

  // Modify src/orders directly on disk without edit-observer -> checkWikiStale must catch fingerprint change
  const ordersIndexPath = path.join(repoDir, 'src', 'orders', 'index.mjs');
  fs.writeFileSync(ordersIndexPath, `${fs.readFileSync(ordersIndexPath, 'utf8')}\nexport function cancelOrder() { return false; }\n`);
  // Also add an untracked module
  fs.mkdirSync(path.join(repoDir, 'src', 'billing'), { recursive: true });
  fs.writeFileSync(path.join(repoDir, 'src', 'billing', 'invoice.mjs'), 'export function createInvoice() { return 1; }\n');

  const staleRes = await checkWikiStale(db, repoDir);
  ok(staleRes.stalePages.some((p) => p.slug === 'src/orders'), 'checkWikiStale detects content_changed on src/orders');
  ok(staleRes.newModules.includes('src/billing'), 'checkWikiStale detects new untracked module src/billing');

  // Re-init after code change must preserve agent prose on src/orders AND flag stale=true
  await initWiki(db, repoDir);
  const ordersAfterEdit = getWikiPage(db, repoDir, 'src/orders');
  ok(ordersAfterEdit.summary_l0.includes('authenticated order submission'), 'initWiki still preserves agent prose after code change');
  ok(ordersAfterEdit.stale === true, 'initWiki marks agent page stale when fingerprint differs');

  // ------------------------------------------------------------------ 4. Bidirectional .z-wiki Markdown sync
  console.log('z-brain: bidirectional .z-wiki Markdown import/export');
  const authMdPath = path.join(repoDir, '.z-wiki', 'modules', 'src--auth.md');
  const authMd = fs.readFileSync(authMdPath, 'utf8').replace('stale: true', 'stale: false')
    + '\n\n## Details (L1)\nManually curated human security note.\n';
  fs.writeFileSync(authMdPath, authMd);
  const bumpTime = new Date(Date.now() + 10_000);
  fs.utimesSync(authMdPath, bumpTime, bumpTime);

  const syncRes = syncWikiMarkdown(db, repoDir, { direction: 'import' });
  ok(syncRes.imported >= 1, `syncWikiMarkdown imported human edit (${syncRes.imported})`);
  const importedAuth = getWikiPage(db, repoDir, 'src/auth');
  ok(importedAuth.content_l1.includes('Manually curated human security note'), 'imported Markdown body persisted in SQLite');
  ok(importedAuth.updated_by === 'human', 'imported Markdown edit recorded updated_by=human');

  const l0Text = getWikiL0Map(db, repoDir);
  ok(l0Text.includes('[Z-BRAIN WIKI L0]') && l0Text.includes('src/orders'), 'getWikiL0Map renders compact overview');
  const pageText = getWikiPageView(db, repoDir, 'src/orders');
  ok(pageText.includes('Code Citations') && pageText.includes('submitOrder'), 'getWikiPageView includes citations');

  // ------------------------------------------------------------------ 5. Interactive SVG + Mermaid Viewer & Live Server
  console.log('z-brain: interactive SVG/Mermaid viewer & ephemeral HTTP server');
  const xssData = await collectWikiViewerData(db, repoDir);
  ok(Array.isArray(xssData.cards) && xssData.cards.length === 4, `collectWikiViewerData returns 4 system cards (got ${xssData.cards?.length})`);
  for (const cardSlug of ['card/tech-stack', 'card/build-setup', 'card/conventions', 'card/architecture-hubs']) {
    ok(xssData.cards.some((c) => c.slug === cardSlug), `includes system card ${cardSlug}`);
  }
  xssData.modules[0].summary_l0 = 'Test <script>alert(1)</script> summary';
  const html = renderWikiViewerHtml(xssData);
  ok(html.includes('id="diagramSvg"') && html.includes('id="mermaidSource"'), 'viewer contains inline SVG diagram and Mermaid panel');
  ok(html.includes('id="loadingOverlay"') && html.includes('id="emptyOverlay"') && html.includes('id="errorBanner"'), 'viewer implements 4-state UI containers');
  ok(html.includes('layoutMode') && html.includes('btnRelayout') && html.includes('btnEdgeMode') && html.includes('groupsLayer'), 'viewer includes diagram rearrangement controls');
  ok(html.includes('statBranchPill') && html.includes('tree-group') && html.includes('System Cards'), 'viewer includes tree sidebar, system cards, and branch pill');
  ok(html.includes('ui/notifications/tool-result') && html.includes('ui/notifications/host-context-changed') && html.includes('com.google.antigravity/toggle-aux-pane'), 'viewer implements Antigravity MCP App side-pane protocol');
  ok(!/<script[^>]+src=["']https?:/i.test(html), 'viewer loads zero external CDN scripts');
  ok(!html.includes('<script>alert(1)</script>'), 'viewer safely escapes embedded JSON payloads');

  const viewerOut = await writeWikiViewer(db, repoDir);
  ok(fs.existsSync(viewerOut.outPath), `writeWikiViewer created ${path.basename(viewerOut.outPath)}`);

  const srv = await startWikiViewerServer(db, repoDir, { port: 0 });
  try {
    const htmlRes = await fetch(srv.url);
    ok(htmlRes.status === 200 && (await htmlRes.text()).includes('id="diagramSvg"'), 'live viewer HTTP / returns 200 HTML');
    const apiRes = await fetch(`${srv.url}api/wiki`);
    const apiJson = await apiRes.json();
    ok(apiRes.status === 200 && Array.isArray(apiJson.modules) && apiJson.modules.length >= 4, 'live viewer /api/wiki returns structured modules');
  } finally {
    await srv.close();
  }

  closeDb();

  // ------------------------------------------------------------------ 6. Live MCP stdio tests (z-token + z-brain)
  console.log('mcp: z-token repo_map & z-brain zbrain_wiki + resources/read');
  async function runMcpSession(serverRel, fn) {
    const serverPath = path.join(root, serverRel);
    const child = spawn(process.execPath, [serverPath], {
      cwd: repoDir,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        Z_PLUGIN_WORKSPACE: repoDir,
        ZBRAIN_DB_PATH: dbPath,
        ZBRAIN_OBSERVER: '0',
        TOKEN_DIET_DATA: path.join(tmpRoot, 'ledger'),
      },
    });
    const pending = new Map();
    let nextId = 1;
    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      if (!line.trim()) return;
      try {
        const msg = JSON.parse(line);
        if (msg.id && pending.has(msg.id)) {
          pending.get(msg.id)(msg);
          pending.delete(msg.id);
        }
      } catch {}
    });
    const rpc = (method, params) => new Promise((resolve, reject) => {
      const id = nextId++;
      const t = setTimeout(() => reject(new Error(`MCP timeout ${method}`)), 15000);
      pending.set(id, (msg) => { clearTimeout(t); resolve(msg); });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
    try {
      await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'wiki-test', version: '1.0' } });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
      return await fn(rpc);
    } finally {
      child.stdin.end();
      await new Promise((resolve) => {
        const t = setTimeout(() => {
          try { child.kill(); } catch {}
          resolve();
        }, 1500);
        child.once('close', () => {
          clearTimeout(t);
          resolve();
        });
      });
    }
  }

  await runMcpSession('plugins/z-token/scripts/mcp-server.mjs', async (rpc) => {
    const res = await rpc('tools/call', { name: 'repo_map', arguments: { path: repoDir, includeMermaid: true } });
    const text = res.result?.content?.[0]?.text || '';
    ok(!res.result?.isError && text.includes('[REPO MAP]') && text.includes('```mermaid'), 'z-token repo_map MCP tool succeeds with Mermaid');
  });

  await runMcpSession('plugins/z-brain/scripts/mcp-server.mjs', async (rpc) => {
    const toolsRes = await rpc('tools/list', {});
    const wikiTool = (toolsRes.result?.tools || []).find((t) => t.name === 'zbrain_wiki');
    const entrypoints = wikiTool?._meta?.['com.google.antigravity/ui']?.entrypoints || [];
    ok(
      entrypoints.some((e) => e.type === 'aux_pane' && e.title === 'Repo Wiki')
        && entrypoints.some((e) => e.type === 'global' && e.title === 'Repo Wiki'),
      'zbrain_wiki exposes aux_pane and global Antigravity entrypoints'
    );

    const defaultRes = await rpc('tools/call', { name: 'zbrain_wiki', arguments: { workspace: repoDir } });
    ok(
      !defaultRes.result?.isError
        && (defaultRes.result?.content?.[0]?.text || '').includes('[Z-BRAIN WIKI L0]')
        && Array.isArray(defaultRes.result?.structuredContent?.modules),
      'zbrain_wiki() with omitted action returns L0 map + structuredContent for side pane'
    );

    const mapRes = await rpc('tools/call', { name: 'zbrain_wiki', arguments: { action: 'map', workspace: repoDir } });
    ok(!mapRes.result?.isError && (mapRes.result?.content?.[0]?.text || '').includes('[Z-BRAIN WIKI L0]'), 'zbrain_wiki(map) responds via MCP');

    const viewRes = await rpc('tools/call', { name: 'zbrain_wiki', arguments: { action: 'view', workspace: repoDir } });
    ok(viewRes.result?._meta?.['ui/resourceUri'] === 'ui://z-brain/wiki.html', 'zbrain_wiki(view) returns ui/resourceUri meta');

    const resList = await rpc('resources/list', {});
    ok((resList.result?.resources || []).some((r) => r.uri === 'ui://z-brain/wiki.html'), 'z-brain resources/list exposes ui://z-brain/wiki.html');

    const resRead = await rpc('resources/read', { uri: 'ui://z-brain/wiki.html' });
    const htmlContent = resRead.result?.contents?.[0]?.text || '';
    ok(htmlContent.includes('id="diagramSvg"'), 'z-brain resources/read returns interactive wiki HTML');
  });

  // ------------------------------------------------------------------ 7. CLI smoke test in isolated workspace
  console.log('cli: z-plugin wiki init & view');
  const cliBin = path.join(root, 'bin', 'z-plugin.mjs');
  const cliOut = path.join(tmpRoot, 'cli-viewer.html');
  const cliRes = spawnSync(process.execPath, [cliBin, 'wiki', 'view', `--out=${cliOut}`, '--json'], {
    cwd: repoDir,
    encoding: 'utf8',
    env: { ...process.env, Z_PLUGIN_WORKSPACE: repoDir, ZBRAIN_DB_PATH: dbPath, ZBRAIN_OBSERVER: '0' },
  });
  ok(cliRes.status === 0 && fs.existsSync(cliOut), `CLI z-plugin wiki view succeeded (${cliRes.stderr || 'ok'})`);

  // ------------------------------------------------------------------ 8. Git-incremental staleness in isolated git repo
  console.log('git: incremental stale detection against baseline_commit');
  const gitRepoDir = path.join(tmpRoot, 'git-repo');
  const gitDbPath = path.join(tmpRoot, 'data', 'git-brain.sqlite');
  fs.mkdirSync(path.join(gitRepoDir, 'modA'), { recursive: true });
  fs.mkdirSync(path.join(gitRepoDir, 'modB'), { recursive: true });
  fs.writeFileSync(path.join(gitRepoDir, 'modA', 'a.mjs'), 'export function fnA() { return 1; }\n');
  fs.writeFileSync(path.join(gitRepoDir, 'modB', 'b.mjs'), 'export function fnB() { return 2; }\n');
  spawnSync('git', ['init'], { cwd: gitRepoDir, stdio: 'ignore' });
  spawnSync('git', ['config', 'user.email', 'wiki-test@example.com'], { cwd: gitRepoDir, stdio: 'ignore' });
  spawnSync('git', ['config', 'user.name', 'Wiki Test'], { cwd: gitRepoDir, stdio: 'ignore' });
  spawnSync('git', ['add', '.'], { cwd: gitRepoDir, stdio: 'ignore' });
  spawnSync('git', ['commit', '-m', 'init'], { cwd: gitRepoDir, stdio: 'ignore' });

  const gitDb = getDb(gitDbPath);
  const gitInit = await initWiki(gitDb, gitRepoDir);
  ok(Boolean(gitInit.baselineCommit), 'git initWiki records baseline_commit');
  ok(getWikiMeta(gitDb, gitInit.workspace)?.baseline_commit === gitInit.baselineCommit, 'wiki_meta stores baseline_commit');

  fs.writeFileSync(path.join(gitRepoDir, 'modA', 'a.mjs'), 'export function fnA() { return 42; }\n');
  const gitStale = await checkWikiStale(gitDb, gitRepoDir);
  ok(gitStale.mode === 'git_incremental', `checkWikiStale uses git_incremental mode (got ${gitStale.mode})`);
  const gitStaleSlugs = gitStale.stalePages.map((p) => p.slug);
  ok(gitStaleSlugs.includes('modA') && !gitStaleSlugs.includes('modB'), 'git_incremental marks only modified modA stale');
  closeDb();

  console.log('\nall wiki tests passed!');
} finally {
  try { closeDb(); } catch {}
  try { fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
}

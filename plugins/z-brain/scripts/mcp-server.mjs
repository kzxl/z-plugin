#!/usr/bin/env node
/**
 * Z-Brain MCP Server (Model Context Protocol)
 * Lightweight, zero-overhead stdio JSON-RPC 2.0 server.
 * Optimized for context preservation and sub-millisecond retrieval via local SQLite FTS5.
 */

import readline from 'node:readline';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  getDb,
  getDbPath,
  getAtomById,
  countAtoms,
  getDbStats,
  getRecentAtoms,
  getRecentObservations,
  insertObservation,
  getKnowledgeByFile,
  getFileIndexEntry,
  getFileHistory,
  getRecentFileEvents,
  getFileObserverStats,
  getWikiStats,
  listWikiWorkspaces
} from './lib/db.mjs';
import {
  initWiki,
  checkWikiStale,
  upsertWikiSemantic,
  syncWikiMarkdown,
  getWikiL0Map,
  getWikiPageView,
  collectWikiViewerData,
  searchWikiPages
} from './lib/wiki.mjs';
import { renderWikiViewerHtml, writeWikiViewer } from './lib/wiki-viewer.mjs';
import { searchKnowledge } from './lib/search.mjs';
import {
  formatL0Progressive,
  formatDeepView,
  formatTerminalTable,
  formatTimeline,
  formatFileKnowledge,
  formatFileHistory,
  formatRecentChanges,
  formatImpact
} from './lib/format.mjs';
import { harvestKnowledge } from './lib/harvest.mjs';
import { harvestFromGit } from './lib/git-harvester.mjs';
import {
  ensureObserver,
  flushSpool,
  maybeReconcile,
  getObserverStatus
} from './lib/edit-observer.mjs';
import { isNonProjectSystemDir, resolveWorkspace, toWorkspaceRel } from './lib/workspace.mjs';
import { buildPreflight } from './lib/preflight.mjs';
import { compactKnowledge, supersedeAtom } from './lib/compaction.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WIKI_PANEL_URI = 'ui://z-brain/wiki.html';

// Read plugin metadata
let pluginMeta = { name: 'z-brain', version: '1.0.0' };
try {
  const metaPath = path.resolve(__dirname, '..', 'plugin.json');
  if (fs.existsSync(metaPath)) {
    pluginMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  }
} catch {}

const db = getDb();
let lastWikiWorkspace = null;

function resolveWikiWorkspace(explicitWorkspace) {
  if (explicitWorkspace && String(explicitWorkspace).trim()) {
    const root = resolveWorkspace(explicitWorkspace);
    if (!isNonProjectSystemDir(root)) lastWikiWorkspace = root;
    return root;
  }
  if (lastWikiWorkspace && fs.existsSync(lastWikiWorkspace)) {
    return lastWikiWorkspace;
  }
  const envWs = process.env.Z_PLUGIN_WORKSPACE || process.env.ZBRAIN_WORKSPACE;
  if (envWs && String(envWs).trim()) {
    const root = resolveWorkspace(envWs);
    if (!isNonProjectSystemDir(root)) return root;
  }
  const cwdRoot = resolveWorkspace(process.cwd());
  if (!isNonProjectSystemDir(cwdRoot)) {
    return cwdRoot;
  }
  try {
    for (const row of listWikiWorkspaces(db)) {
      if (row.workspace && !isNonProjectSystemDir(row.workspace) && fs.existsSync(row.workspace)) {
        return row.workspace;
      }
    }
  } catch {}
  return null;
}

const TOOLS = [
  {
    name: 'zbrain_fetch',
    description:
      'Compact PRE-task context sweep. Returns progressive disclosure L0 index (Gotcha/Fix) with minimal token overhead (~30-50 tokens/item). Call before complex coding/refactoring tasks.',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'Task description or context query' },
        project: { type: 'string', description: 'Project name (e.g. agentic-core, ua, erp). Defaults to current project or global.' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Optional tag filters (e.g. ["tech:ua", "pattern:architecture"])' },
        limit: { type: 'number', description: 'Maximum number of items to return (default: 5)' }
      },
      required: ['task']
    }
  },
  {
    name: 'zbrain_view',
    description:
      'Inspect full details, code snippet, and evidence for a specific knowledge atom by ID. Use only when deep implementation details from L0 index are required.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'number', description: 'Knowledge atom ID to view' }
      },
      required: ['id']
    }
  },
  {
    name: 'zbrain_harvest',
    description:
      'POST-task knowledge harvesting. Save atomic lesson into local SQLite brain without token waste. Format: "<problem> | <cause> | <fix>".',
    inputSchema: {
      type: 'object',
      properties: {
        lesson: { type: 'string', description: 'Lesson string in "<problem> | <cause> | <fix>" format' },
        project: { type: 'string', description: 'Project name (e.g. agentic-core, erp, ua)' },
        tags: { type: 'array', items: { type: 'string' }, description: 'At least 2 tags: 1 domain, 1 tech tag' },
        trust_level: { type: 'string', enum: ['verified_fact', 'observation', 'hypothesis'], description: 'Trust level (default: observation)' },
        evidence: { type: 'string', description: 'Verification evidence (e.g. "build:ok", test logs)' },
        files: { type: 'array', items: { type: 'string' }, description: 'Associated files affected by this lesson' }
      },
      required: ['lesson', 'tags']
    }
  },
  {
    name: 'zbrain_query',
    description:
      'Search knowledge items using FTS5 keyword matching and trust-weighted ranking.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search keywords or question' },
        project: { type: 'string', description: 'Optional project scope' },
        limit: { type: 'number', description: 'Max results (default: 5)' }
      },
      required: ['query']
    }
  },
  {
    name: 'zbrain_timeline',
    description:
      'Inspect recent project decisions, architectural choices, and activity milestones chronologically.',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: 'Optional project scope' },
        limit: { type: 'number', description: 'Max items (default: 10)' }
      }
    }
  },
  {
    name: 'zbrain_file',
    description:
      'Look up knowledge atoms, past gotchas, and architectural decisions associated with a specific file or path.',
    inputSchema: {
      type: 'object',
      properties: {
        file: { type: 'string', description: 'File path or file name to inspect' },
        limit: { type: 'number', description: 'Max items (default: 5)' }
      },
      required: ['file']
    }
  },
  {
    name: 'zbrain_history',
    description:
      'Inspect the automatic edit history of a file: operation, tool, line delta and redacted patch. Captured by host hooks plus the workspace watcher/reconcile.',
    inputSchema: {
      type: 'object',
      properties: {
        file: { type: 'string', description: 'File path or file name to inspect' },
        project: { type: 'string', description: 'Optional project scope' },
        limit: { type: 'number', description: 'Max events (default: 12, capped in output for token diet)' }
      },
      required: ['file']
    }
  },
  {
    name: 'zbrain_changes',
    description:
      'List recent file changes captured automatically in the current workspace, newest first.',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: 'Optional project scope' },
        limit: { type: 'number', description: 'Max events (default: 10, capped in output for token diet)' }
      }
    }
  },
  {
    name: 'zbrain_impact',
    description:
      'Impact summary for a file: index metadata (size/language/hash), recent edit events, and related knowledge atoms and observations. Pass brief=true before editing to get a hard-capped pre-flight brief with call-graph blast radius, churn, co-edited files, impacted test files, gotchas and language invariants.',
    inputSchema: {
      type: 'object',
      properties: {
        file: { type: 'string', description: 'File path or file name to inspect' },
        project: { type: 'string', description: 'Optional project scope' },
        limit: { type: 'number', description: 'Max related items (default: 5)' },
        brief: { type: 'boolean', description: 'Return the compact pre-edit brief instead of the full impact summary (default: false)' },
        symbol: { type: 'string', description: 'Optional symbol to focus the blast radius; defaults to the file\'s types/functions' },
        budget: { type: 'number', description: 'Brief token budget (default: 300, clamped 60-800)' }
      },
      required: ['file']
    }
  },
  {
    name: 'zbrain_observe',
    description:
      'Record a technical decision, milestone, or architectural discovery for the current project into episodic memory.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Concise title of the decision or discovery' },
        summary: { type: 'string', description: 'Brief rationale or summary' },
        project: { type: 'string', description: 'Project name' },
        type: { type: 'string', enum: ['decision', 'milestone', 'discovery', 'refactor', 'bugfix'], description: 'Category' },
        files: { type: 'array', items: { type: 'string' }, description: 'Associated file paths' }
      },
      required: ['title', 'summary']
    }
  },
  {
    name: 'zbrain_harvest_git',
    description:
      'Auto-distill knowledge atom [Problem -> Cause -> Fix] from recent Git commit(s) or staged changes and store into SQLite FTS5 database.',
    inputSchema: {
      type: 'object',
      properties: {
        commit: { type: 'string', description: 'Git commit ref (default: HEAD)' },
        project: { type: 'string', description: 'Project name override' }
      }
    }
  },
  {
    name: 'zbrain_status',
    description:
      'Inspect Z-Brain health, total atom count, SQLite file size, and cache status.',
    inputSchema: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'zbrain_compact',
    description:
      'Consolidate clusters of similar active knowledge atoms into canonical verified_fact blocks, or supersede an older atom with a newer one.',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: 'Optional project scope to compact (defaults to all projects)' },
        minClusterSize: { type: 'number', description: 'Minimum cluster size to compact (default: 3)' },
        dryRun: { type: 'boolean', description: 'Preview candidate clusters without mutating the database (default: false)' },
        supersede: {
          type: 'object',
          description: 'Optional direct supersede operation ({ oldId, newId, reason })',
          properties: {
            oldId: { type: 'number', description: 'Older atom ID to mark as superseded' },
            newId: { type: 'number', description: 'Newer atom ID that supersedes oldId' },
            reason: { type: 'string', description: 'Optional reason for superseding' }
          },
          required: ['oldId', 'newId']
        }
      }
    }
  },
  {
    name: 'zbrain_wiki',
    title: 'Repo Wiki',
    description:
      'Repo Wiki knowledge base: deterministic topology init, L0 architecture map, L1 module card, FTS5 search, semantic enrichment, stale check, bidirectional .z-wiki/ sync, and built-in interactive SVG/Mermaid viewer.',
    _meta: {
      'ui/resourceUri': WIKI_PANEL_URI,
      ui: { resourceUri: WIKI_PANEL_URI, visibility: ['model', 'app'] },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Repo Wiki' },
          { type: 'global', title: 'Repo Wiki' }
        ]
      }
    },
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['init', 'map', 'page', 'search', 'update', 'stale', 'sync', 'view'],
          description: 'Wiki action to perform (defaults to built-in view when omitted)'
        },
        slug: { type: 'string', description: 'Module or page slug (for page/update, e.g. "overview" or "plugins/z-token")' },
        query: { type: 'string', description: 'Search keywords (for action="search")' },
        title: { type: 'string', description: 'Page title (for action="update")' },
        kind: { type: 'string', enum: ['overview', 'module', 'workflow', 'card'], description: 'Page kind (for action="update")' },
        parent_slug: { type: 'string', description: 'Optional parent module slug for hierarchical drill-down' },
        ordinal: { type: 'number', description: 'Optional sort order within parent or cards' },
        full_scan: { type: 'boolean', description: 'Force full filesystem fingerprint scan (for action="stale", default: false uses fast git diff)' },
        summary_l0: { type: 'string', description: 'Concise 1-line L0 summary (for action="update")' },
        content_l1: { type: 'string', description: 'Detailed Markdown documentation (for action="update")' },
        mermaid: { type: 'string', description: 'Optional Mermaid diagram (for action="update")' },
        source_files: { type: 'array', items: { type: 'string' }, description: 'Associated workspace-relative source files' },
        citations: { type: 'array', items: { type: 'object' }, description: 'Code citations [{file, line, symbol, kind}]' },
        dependencies: { type: 'array', items: { type: 'object' }, description: 'Module dependencies' },
        direction: { type: 'string', enum: ['both', 'export', 'import'], description: 'Sync direction (for action="sync", default: both)' },
        open: { type: 'boolean', description: 'Open viewer HTML in default browser (for action="view", default: false)' },
        out: { type: 'string', description: 'Output directory (for init/sync) or HTML path (for view)' },
        workspace: { type: 'string', description: 'Optional workspace directory override' },
        budget: { type: 'number', description: 'L0 character budget (for action="map", default: 2400)' },
        limit: { type: 'number', description: 'Max search results (default: 5)' }
      }
    }
  }
];

async function handleToolCall(name, args) {
  if (typeof args?.workspace === 'string' && args.workspace.trim()) {
    const explicitRoot = resolveWorkspace(args.workspace);
    if (!isNonProjectSystemDir(explicitRoot)) {
      lastWikiWorkspace = explicitRoot;
    }
  }
  try {
    flushSpool(db);
  } catch {}
  try {
    maybeReconcile(db, { intervalMs: 120000, budgetMs: 800 });
  } catch {}

  switch (name) {
    case 'zbrain_fetch': {
      const results = searchKnowledge({
        query: args.task,
        project: args.project,
        tags: args.tags,
        limit: args.limit || 5
      });
      const text = formatL0Progressive(results, args.task);
      return {
        content: [{ type: 'text', text }]
      };
    }

    case 'zbrain_view': {
      const atom = getAtomById(db, Number(args.id));
      const text = formatDeepView(atom);
      return {
        content: [{ type: 'text', text }]
      };
    }

    case 'zbrain_harvest': {
      const res = harvestKnowledge({
        input: args.lesson,
        project: args.project || 'global',
        tags: args.tags || [],
        trust_level: args.trust_level || 'observation',
        evidence: args.evidence,
        files_touched: args.files || []
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(res, null, 2) }]
      };
    }

    case 'zbrain_observe': {
      const id = insertObservation(db, {
        project_id: args.project || 'global',
        type: args.type || 'decision',
        title: args.title,
        summary: args.summary,
        files_touched: args.files || []
      });
      return {
        content: [{ type: 'text', text: `✅ Recorded observation #${id} for project [${args.project || 'global'}].` }]
      };
    }

    case 'zbrain_timeline': {
      const obs = getRecentObservations(db, {
        project: args.project,
        limit: args.limit || 10
      });
      const text = formatTimeline(obs);
      return {
        content: [{ type: 'text', text }]
      };
    }

    case 'zbrain_file': {
      const res = getKnowledgeByFile(db, args.file, {
        limit: args.limit || 5
      });
      const text = formatFileKnowledge(args.file, res.atoms, res.observations);
      return {
        content: [{ type: 'text', text }]
      };
    }

    case 'zbrain_history': {
      const workspace = resolveWorkspace(process.env.Z_PLUGIN_WORKSPACE || process.cwd());
      const events = getFileHistory(db, {
        workspace,
        project: args.project,
        file: args.file,
        limit: args.limit || 12
      });
      return {
        content: [{ type: 'text', text: formatFileHistory(args.file, events) }]
      };
    }

    case 'zbrain_changes': {
      const workspace = resolveWorkspace(process.env.Z_PLUGIN_WORKSPACE || process.cwd());
      const events = getRecentFileEvents(db, {
        workspace,
        project: args.project,
        limit: args.limit || 10
      });
      return {
        content: [{ type: 'text', text: formatRecentChanges(events, workspace) }]
      };
    }

    case 'zbrain_impact': {
      const workspace = resolveWorkspace(process.env.Z_PLUGIN_WORKSPACE || process.cwd());
      if (args.brief) {
        const brief = await buildPreflight({
          db,
          workspace,
          file: args.file,
          symbol: args.symbol,
          project: args.project,
          budget: args.budget,
        });
        return {
          content: [{ type: 'text', text: brief.text }]
        };
      }
      const abs = path.isAbsolute(args.file) ? args.file : path.join(workspace, args.file);
      const rel = toWorkspaceRel(workspace, abs) || args.file;
      const entry = getFileIndexEntry(db, workspace, rel);
      const events = getFileHistory(db, { workspace, file: args.file, limit: 6 });
      const knowledge = getKnowledgeByFile(db, args.file, { limit: args.limit || 5 });
      return {
        content: [{
          type: 'text',
          text: formatImpact(args.file, entry, events, knowledge.atoms, knowledge.observations)
        }]
      };
    }

    case 'zbrain_query': {
      const results = searchKnowledge({
        query: args.query,
        project: args.project,
        limit: args.limit || 5
      });
      const text = formatL0Progressive(results, args.query);
      return {
        content: [{ type: 'text', text }]
      };
    }

    case 'zbrain_harvest_git': {
      const res = harvestFromGit(db, {
        commit: args.commit || 'HEAD',
        project: args.project
      });
      return {
        content: [{ type: 'text', text: res.message || JSON.stringify(res, null, 2) }]
      };
    }

    case 'zbrain_status': {
      const dbPath = getDbPath();
      let sizeBytes = 0;
      try { sizeBytes = fs.statSync(dbPath).size; } catch {}

      const stats = getDbStats(db);
      const workspace = resolveWorkspace(process.env.Z_PLUGIN_WORKSPACE || process.cwd());
      const payload = {
        name: 'z-brain',
        version: pluginMeta.version,
        backend: 'node:sqlite (in-process)',
        ftsEngine: 'FTS5 BM25',
        dbFile: dbPath,
        dbSize: `${(sizeBytes / (1024 * 1024)).toFixed(2)} MB`,
        status: 'online',
        summary: stats,
        observer: {
          ...getObserverStatus(db, { cwd: workspace }),
          ...getFileObserverStats(db, { workspace })
        }
      };

      return {
        content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }]
      };
    }

    case 'zbrain_compact': {
      if (args.supersede && args.supersede.oldId != null && args.supersede.newId != null) {
        const res = supersedeAtom(
          db,
          Number(args.supersede.oldId),
          Number(args.supersede.newId),
          args.supersede.reason || null
        );
        return {
          content: [{ type: 'text', text: JSON.stringify(res, null, 2) }]
        };
      }
      const res = compactKnowledge({
        db,
        project: args.project || null,
        minClusterSize: args.minClusterSize ? Number(args.minClusterSize) : 3,
        dryRun: Boolean(args.dryRun)
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(res, null, 2) }]
      };
    }

    case 'zbrain_wiki': {
      const workspace = resolveWikiWorkspace(args.workspace);
      if (!workspace) {
        return {
          content: [{ type: 'text', text: '[Z-BRAIN WIKI] No project workspace detected. Pass `workspace` explicitly (or run inside a project directory).' }]
        };
      }
      const allowAutoInit = !isNonProjectSystemDir(workspace);
      const action = args.action || 'default_view';
      if (action === 'default_view') {
        const data = await collectWikiViewerData(db, workspace, { autoInit: allowAutoInit });
        const text = getWikiL0Map(db, workspace, { budgetChars: args.budget || 2400 });
        return {
          content: [{ type: 'text', text }],
          structuredContent: data,
          _meta: {
            'ui/resourceUri': WIKI_PANEL_URI,
            ui: { resourceUri: WIKI_PANEL_URI },
          },
        };
      }
      if (action === 'init') {
        const res = await initWiki(db, workspace, {
          outDir: args.out || '.z-wiki',
          writeMarkdown: args.writeMarkdown !== false,
        });
        return {
          content: [{ type: 'text', text: `Initialized Repo Wiki for [${res.project}]: ${res.totalPages} pages (${res.created} created, ${res.updated} updated, ${res.preserved} preserved, ${res.staleCount} stale) in ${res.durationMs}ms.` }],
          structuredContent: res,
        };
      }
      if (action === 'map') {
        const text = getWikiL0Map(db, workspace, { budgetChars: args.budget || 2400 });
        return {
          content: [{ type: 'text', text }],
          structuredContent: getWikiStats(db, workspace),
        };
      }
      if (action === 'page') {
        if (!args.slug) throw new Error('slug is required for zbrain_wiki(action:"page")');
        return { content: [{ type: 'text', text: getWikiPageView(db, workspace, args.slug) }] };
      }
      if (action === 'search') {
        const hits = searchWikiPages(db, { query: args.query || '', workspace, limit: args.limit || 5 });
        const text = hits.length === 0
          ? `[Z-BRAIN WIKI] No pages matching "${args.query || ''}".`
          : hits.map((h) => `- ${h.slug} [${h.stale ? 'STALE' : 'FRESH'}] — ${h.summary_l0}`).join('\n');
        return { content: [{ type: 'text', text }], structuredContent: { hits } };
      }
      if (action === 'update') {
        const saved = upsertWikiSemantic(db, workspace, args);
        return {
          content: [{ type: 'text', text: `Updated wiki page "${saved.slug}" (author=${saved.updated_by}, stale=${saved.stale}).` }],
          structuredContent: saved,
        };
      }
      if (action === 'stale') {
        const res = await checkWikiStale(db, workspace, { fullScan: args.full_scan === true });
        const modeTag = res.mode ? ` [${res.mode}, ${res.durationMs}ms]` : '';
        const text = res.staleCount === 0 && res.newModules.length === 0
          ? `[Z-BRAIN WIKI] All ${res.totalPages} pages are fresh.${modeTag}`
          : `[Z-BRAIN WIKI] ${res.staleCount} stale page(s), ${res.newModules.length} new module(s)${modeTag}:\n`
            + res.stalePages.map((p) => `- ${p.slug}: ${p.stale_reason}`).join('\n');
        return { content: [{ type: 'text', text }], structuredContent: res };
      }
      if (action === 'sync') {
        const res = syncWikiMarkdown(db, workspace, {
          direction: args.direction || 'both',
          outDir: args.out || '.z-wiki',
        });
        return {
          content: [{ type: 'text', text: `Synced wiki (${res.direction}): imported ${res.imported}, exported ${res.exported} to ${res.outDir}` }],
          structuredContent: res,
        };
      }
      if (action === 'view') {
        const res = await writeWikiViewer(db, workspace, {
          outPath: args.out || null,
          open: args.open === true,
          autoInit: allowAutoInit,
        });
        return {
          content: [{ type: 'text', text: `Repo Wiki viewer ready (${res.moduleCount} modules, ${res.edgeCount} edges, ${res.staleCount} stale): ${res.outPath}` }],
          structuredContent: res.data,
          _meta: {
            'ui/resourceUri': WIKI_PANEL_URI,
            ui: { resourceUri: WIKI_PANEL_URI },
          },
        };
      }
      throw new Error(`Unknown zbrain_wiki action: ${action}`);
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

// JSON-RPC 2.0 stdio Loop
const rl = readline.createInterface({ input: process.stdin, terminal: false });

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

rl.on('line', (line) => {
  const str = line.trim();
  if (!str) return;

  let req;
  try {
    req = JSON.parse(str);
  } catch (err) {
    send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    return;
  }

  const { id, method, params } = req;

  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: params?.protocolVersion || '2024-11-05',
        serverInfo: { name: 'z-brain', version: pluginMeta.version },
        capabilities: { tools: {}, resources: {} }
      }
    });
    return;
  }

  if (method === 'notifications/initialized') {
    return; // Ack
  }

  if (method === 'resources/list') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        resources: [
          {
            uri: WIKI_PANEL_URI,
            name: 'Z-Brain Repo Wiki',
            description: 'Interactive repository architecture diagram and module wiki inspector',
            mimeType: 'text/html;profile=mcp-app'
          }
        ]
      }
    });
    return;
  }

  if (method === 'resources/templates/list') {
    send({ jsonrpc: '2.0', id, result: { resourceTemplates: [] } });
    return;
  }

  if (method === 'resources/read') {
    if (params?.uri !== WIKI_PANEL_URI) {
      send({ jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown resource: ${params?.uri}` } });
      return;
    }
    const workspace = resolveWikiWorkspace(null);
    if (!workspace) {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          contents: [
            {
              uri: WIKI_PANEL_URI,
              mimeType: 'text/html;profile=mcp-app',
              text: renderWikiViewerHtml({
                project: 'No workspace selected',
                workspace: '',
                modules: [],
                edges: [],
                overview: null,
              }),
              _meta: {
                'ui/resourceUri': WIKI_PANEL_URI,
                ui: { resourceUri: WIKI_PANEL_URI, prefersBorder: false }
              }
            }
          ]
        }
      });
      return;
    }
    Promise.resolve()
      .then(() => collectWikiViewerData(db, workspace, { autoInit: !isNonProjectSystemDir(workspace) }))
      .then((data) => send({
        jsonrpc: '2.0',
        id,
        result: {
          contents: [
            {
              uri: WIKI_PANEL_URI,
              mimeType: 'text/html;profile=mcp-app',
              text: renderWikiViewerHtml(data),
              _meta: {
                'ui/resourceUri': WIKI_PANEL_URI,
                ui: { resourceUri: WIKI_PANEL_URI, prefersBorder: false }
              }
            }
          ]
        }
      }))
      .catch((err) => send({ jsonrpc: '2.0', id, error: { code: -32603, message: err.message } }));
    return;
  }

  if (method === 'tools/list') {
    send({
      jsonrpc: '2.0',
      id,
      result: { tools: TOOLS }
    });
    return;
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    const toolArgs = params?.arguments || {};
    Promise.resolve()
      .then(() => handleToolCall(toolName, toolArgs))
      .then((res) => send({ jsonrpc: '2.0', id, result: res }))
      .catch((err) => send({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: `[ERROR] ${err.message}` }],
          isError: true
        }
      }));
    return;
  }

  // Ping or unhandled
  if (method === 'ping') {
    send({ jsonrpc: '2.0', id, result: {} });
    return;
  }

  send({
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` }
  });
});

// Start automatic capture after the handshake path is wired: watcher + baseline reconcile.
setTimeout(() => {
  try {
    ensureObserver(db);
  } catch {}
}, 0).unref?.();

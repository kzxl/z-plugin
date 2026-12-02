#!/usr/bin/env node
import { searchKnowledge } from './lib/search.mjs';
import {
  formatL0Progressive,
  formatDeepView,
  formatTerminalTable,
  formatTimeline,
  formatFileKnowledge
} from './lib/format.mjs';
import { harvestKnowledge } from './lib/harvest.mjs';
import {
  getDb,
  getDbPath,
  getAtomById,
  countAtoms,
  getRecentAtoms,
  getRecentObservations,
  insertObservation,
  getKnowledgeByFile
} from './lib/db.mjs';
import fs from 'node:fs';
import { resolveWorkspace } from './lib/workspace.mjs';
import { buildPreflight } from './lib/preflight.mjs';
import { compactKnowledge, supersedeAtom } from './lib/compaction.mjs';

const [,, command, ...args] = process.argv;

function printUsage() {
  console.log(`
🧠 Z-Brain CLI — Zero-Overhead Cognitive Engine

Usage:
  z-brain fetch "<task>" [--project=name] [--limit=5]
  z-brain view <id>
  z-brain harvest "<problem> | <cause> | <fix>" [--project=name] [--tags=t1,t2] [--trust=verified_fact] [--files=f1,f2]
  z-brain observe "<title> | <summary>" [--project=name] [--type=decision|milestone|discovery] [--files=f1,f2]
  z-brain recent [--project=name] [--limit=10]
  z-brain timeline [--project=name] [--limit=10]
  z-brain file <path> [--limit=5]
  z-brain preflight <path> [--budget=300] [--symbol=Name]
  z-brain query "<search keywords>"
  z-brain wiki [init|map|page <slug>|search <q>|stale|sync|view] [--open] [--serve] [--out=path]
  z-brain compact [--project=name] [--min-cluster=3] [--dry-run] [--supersede=oldId:newId] [--reason="..."]
  z-brain status
  z-brain db [info|backup|restore|import] [path]
  z-brain export <file.json>
  z-brain import <file.json>
`);
}

if (!command || command === '--help' || command === '-h') {
  printUsage();
  process.exit(0);
}

const db = getDb();

function getArgValue(prefix) {
  const match = args.find(a => a.startsWith(prefix));
  return match ? match.slice(prefix.length) : null;
}

switch (command) {
  case 'fetch': {
    const task = args.find(a => !a.startsWith('--')) || '';
    const project = getArgValue('--project=');
    const limit = parseInt(getArgValue('--limit=') || '5', 10);
    const results = searchKnowledge({ query: task, project, limit });
    console.log(formatL0Progressive(results, task));
    break;
  }

  case 'view': {
    const id = parseInt(args[0], 10);
    if (!id) {
      console.error('Error: Atom ID is required. Example: z-brain view 4360');
      process.exit(1);
    }
    const atom = getAtomById(db, id);
    console.log(formatDeepView(atom));
    break;
  }

  case 'harvest': {
    const lesson = args.find(a => !a.startsWith('--'));
    if (!lesson) {
      console.error('Error: Lesson content is required.');
      process.exit(1);
    }
    const project = getArgValue('--project=') || 'global';
    const rawTags = getArgValue('--tags=');
    const tags = rawTags ? rawTags.split(',').map(t => t.trim()) : ['general'];
    const trust = getArgValue('--trust=') || 'observation';
    const evidence = getArgValue('--evidence=');
    const rawFiles = getArgValue('--files=');
    const files = rawFiles ? rawFiles.split(',').map(f => f.trim()) : [];

    const res = harvestKnowledge({
      input: lesson,
      project,
      tags,
      trust_level: trust,
      evidence,
      files_touched: files
    });
    console.log(`✅ [Z-BRAIN HARVEST] Atom #${res.id} saved in SQLite.`);
    break;
  }

  case 'observe': {
    const raw = args.find(a => !a.startsWith('--'));
    if (!raw) {
      console.error('Error: Observation text is required. Format: "<title> | <summary>"');
      process.exit(1);
    }
    const parts = raw.split('|').map(s => s.trim());
    const title = parts[0] || 'Observation';
    const summary = parts.slice(1).join(' | ') || title;
    const project = getArgValue('--project=') || 'global';
    const type = getArgValue('--type=') || 'decision';
    const rawFiles = getArgValue('--files=');
    const files = rawFiles ? rawFiles.split(',').map(f => f.trim()) : [];

    const id = insertObservation(db, {
      project_id: project,
      type,
      title,
      summary,
      files_touched: files
    });
    console.log(`✅ [Z-BRAIN OBSERVE] Observation #${id} recorded for project [${project}].`);
    break;
  }

  case 'recent': {
    const project = getArgValue('--project=');
    const limit = parseInt(getArgValue('--limit=') || '10', 10);
    const atoms = getRecentAtoms(db, { project, limit });
    console.log(formatTerminalTable(atoms));
    break;
  }

  case 'timeline': {
    const project = getArgValue('--project=');
    const limit = parseInt(getArgValue('--limit=') || '10', 10);
    const obs = getRecentObservations(db, { project, limit });
    console.log(formatTimeline(obs));
    break;
  }

  case 'file': {
    const filePath = args.find(a => !a.startsWith('--'));
    if (!filePath) {
      console.error('Error: File path is required. Example: z-brain file src/OrderService.cs');
      process.exit(1);
    }
    const limit = parseInt(getArgValue('--limit=') || '5', 10);
    const res = getKnowledgeByFile(db, filePath, { limit });
    console.log(formatFileKnowledge(filePath, res.atoms, res.observations));
    break;
  }

  case 'preflight': {
    const filePath = args.find(a => !a.startsWith('--'));
    if (!filePath) {
      console.error('Error: File path is required. Example: z-brain preflight src/OrderService.cs');
      process.exit(1);
    }
    const brief = await buildPreflight({
      db,
      workspace: resolveWorkspace(process.env.Z_PLUGIN_WORKSPACE || process.cwd()),
      file: filePath,
      symbol: getArgValue('--symbol='),
      budget: parseInt(getArgValue('--budget=') || '300', 10)
    });
    console.log(brief.text);
    break;
  }

  case 'query': {
    const query = args.find(a => !a.startsWith('--')) || '';
    const results = searchKnowledge({ query, limit: 5 });
    console.log(formatL0Progressive(results, query));
    break;
  }

  case 'wiki': {
    const wikiMod = await import('./lib/wiki.mjs');
    const viewerMod = await import('./lib/wiki-viewer.mjs');
    const workspace = resolveWorkspace(process.env.Z_PLUGIN_WORKSPACE || process.cwd());
    const positionals = args.filter(a => !a.startsWith('--'));
    const sub = (positionals[0] || 'map').toLowerCase();
    const target = positionals.slice(1).join(' ').trim();
    const outPath = getArgValue('--out=');
    const open = args.includes('--open');
    const serve = args.includes('--serve');
    const port = parseInt(getArgValue('--port=') || '0', 10);
    const direction = args.includes('--import') ? 'import' : (args.includes('--export') ? 'export' : 'both');

    if (sub === 'init') {
      const res = await wikiMod.initWiki(db, workspace, { outDir: outPath || '.z-wiki' });
      console.log(`✅ [Z-BRAIN WIKI] ${res.project}: ${res.totalPages} pages (${res.created} created, ${res.updated} updated, ${res.preserved} preserved) in ${res.durationMs}ms`);
    } else if (sub === 'page') {
      if (!target) { console.error('Error: slug required'); process.exit(1); }
      console.log(wikiMod.getWikiPageView(db, workspace, target));
    } else if (sub === 'search') {
      const hits = wikiMod.searchWikiPages(db, { query: target, workspace, limit: 8 });
      console.log(hits.length ? hits.map(h => `- ${h.slug} [${h.stale ? 'STALE' : 'FRESH'}] — ${h.summary_l0}`).join('\n') : `No wiki matches for "${target}".`);
    } else if (sub === 'stale') {
      const res = await wikiMod.checkWikiStale(db, workspace);
      console.log(`Stale: ${res.staleCount}/${res.totalPages} (${res.newModules.length} new modules)`);
      for (const p of res.stalePages) console.log(`  - ${p.slug}: ${p.stale_reason}`);
    } else if (sub === 'sync') {
      const res = wikiMod.syncWikiMarkdown(db, workspace, { direction, outDir: outPath || '.z-wiki' });
      console.log(`✅ [Z-BRAIN WIKI SYNC] ${res.direction}: imported ${res.imported}, exported ${res.exported} -> ${res.outDir}`);
    } else if (sub === 'view') {
      if (serve) {
        const srv = await viewerMod.startWikiViewerServer(db, workspace, { port });
        console.log(`🌐 Wiki viewer serving at ${srv.url}`);
        if (open) await viewerMod.openInBrowser(srv.url);
        await new Promise((resolve) => process.on('SIGINT', async () => { await srv.close(); resolve(); }));
      } else {
        const res = await viewerMod.writeWikiViewer(db, workspace, { outPath, open, autoInit: true });
        console.log(`✅ [Z-BRAIN WIKI VIEWER] ${res.moduleCount} modules, ${res.edgeCount} edges -> ${res.outPath}`);
      }
    } else {
      console.log(wikiMod.getWikiL0Map(db, workspace));
    }
    break;
  }

  case 'compact': {
    const supersedeArg = getArgValue('--supersede=');
    if (supersedeArg) {
      const [oldStr, newStr] = supersedeArg.split(':');
      const reason = getArgValue('--reason=');
      const res = supersedeAtom(db, Number(oldStr), Number(newStr), reason);
      console.log(JSON.stringify(res, null, 2));
      break;
    }
    const project = getArgValue('--project=');
    const minClusterSize = parseInt(getArgValue('--min-cluster=') || getArgValue('--minClusterSize=') || '3', 10);
    const dryRun = args.includes('--dry-run');
    const res = compactKnowledge({ db, project, minClusterSize, dryRun });
    console.log(JSON.stringify(res, null, 2));
    break;
  }

  case 'status': {
    const count = countAtoms(db);
    const dbPath = getDbPath();
    const size = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0;
    const schemaVersion = Number(db.prepare('PRAGMA user_version').get()?.user_version || 0);
    console.log(`
🧠 Z-Brain Engine Status:
  • Backend: Pure Local SQLite WAL (node:sqlite)
  • Architecture: Zero-Server, Zero-Network, Zero-AME
  • Storage Path: ${dbPath}
  • Schema Version: ${schemaVersion}
  • File Size: ${(size / (1024 * 1024)).toFixed(2)} MB
  • Total Knowledge Atoms: ${count}
  • FTS Engine: FTS5 BM25 Active
  • Concurrency: WAL mode (Zero read-write locks)
`);
    break;
  }

  case 'db': {
    const admin = await import('./lib/db-admin.mjs');
    const [sub = 'info', target] = args;
    if (sub === 'info') {
      console.log(admin.formatDbInfo(admin.dbInfo(db)));
    } else if (sub === 'backup') {
      const res = admin.backupDb(db, target);
      console.log(`Backed up ${(res.bytes / (1024 * 1024)).toFixed(2)} MB → ${res.path}`);
    } else if (sub === 'restore') {
      if (!target) {
        console.error('Usage: z-brain db restore <file.sqlite>');
        process.exit(1);
      }
      const res = admin.restoreDb(db, target);
      console.log(`Restored ${res.atoms} atoms → ${res.restored}\nPrevious state backed up to ${res.backup}`);
    } else if (sub === 'import') {
      if (!target) {
        console.error('Usage: z-brain db import <file.sqlite>');
        process.exit(1);
      }
      const res = admin.importDbFromPath(db, target);
      console.log(`Imported ${res.atoms} atoms, ${res.files} files, ${res.events} events, ${res.observations} observations from ${target}`);
    } else {
      console.error(`Unknown db subcommand: ${sub}`);
      printUsage();
      process.exit(1);
    }
    break;
  }

  case 'export': {
    const file = args[0] || 'zbrain-backup.json';
    import('./lib/migrate.mjs').then(m => {
      const n = m.exportToJson(file);
      console.log(`Exported ${n} atoms to ${file}`);
    });
    break;
  }

  case 'import': {
    const file = args[0];
    if (!file) {
      console.error('File required: z-brain import <file.json>');
      process.exit(1);
    }
    import('./lib/migrate.mjs').then(m => {
      const n = m.importFromJson(file);
      console.log(`Imported ${n} atoms from ${file}`);
    });
    break;
  }

  default:
    console.error(`Unknown command: ${command}`);
    printUsage();
    process.exit(1);
}

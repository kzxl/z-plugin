// z-brain SQLite schema: tables, FTS5 indexes, triggers, and idempotent column migrations.
import path from 'node:path';

export function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS knowledge_atoms (
      id INTEGER PRIMARY KEY,
      project_id TEXT NOT NULL DEFAULT 'global',
      scope TEXT NOT NULL DEFAULT 'project',
      trust_level TEXT NOT NULL DEFAULT 'observation',
      question TEXT NOT NULL,
      answer TEXT NOT NULL,
      gotcha_fix TEXT,
      tags TEXT NOT NULL DEFAULT '[]',
      evidence TEXT DEFAULT '[]',
      category TEXT DEFAULT 'general',
      confidence REAL DEFAULT 0.5,
      pinned INTEGER DEFAULT 0,
      files_touched TEXT DEFAULT '[]',
      valid_from TEXT,
      valid_to TEXT,
      superseded_by INTEGER DEFAULT NULL,
      compacted_into INTEGER DEFAULT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_atoms_project ON knowledge_atoms(project_id);
    CREATE INDEX IF NOT EXISTS idx_atoms_scope ON knowledge_atoms(scope);
    CREATE INDEX IF NOT EXISTS idx_atoms_trust ON knowledge_atoms(trust_level);
    CREATE INDEX IF NOT EXISTS idx_atoms_superseded ON knowledge_atoms(superseded_by);

    CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_fts USING fts5(
      question,
      answer,
      gotcha_fix,
      tags,
      content='knowledge_atoms',
      content_rowid='id'
    );

    -- Sync triggers between master table and FTS index
    CREATE TRIGGER IF NOT EXISTS trg_atoms_ai AFTER INSERT ON knowledge_atoms BEGIN
      INSERT INTO knowledge_fts(rowid, question, answer, gotcha_fix, tags)
      VALUES (new.id, new.question, new.answer, new.gotcha_fix, new.tags);
    END;

    CREATE TRIGGER IF NOT EXISTS trg_atoms_ad AFTER DELETE ON knowledge_atoms BEGIN
      INSERT INTO knowledge_fts(knowledge_fts, rowid, question, answer, gotcha_fix, tags)
      VALUES ('delete', old.id, old.question, old.answer, old.gotcha_fix, old.tags);
    END;

    CREATE TRIGGER IF NOT EXISTS trg_atoms_au AFTER UPDATE ON knowledge_atoms BEGIN
      INSERT INTO knowledge_fts(knowledge_fts, rowid, question, answer, gotcha_fix, tags)
      VALUES ('delete', old.id, old.question, old.answer, old.gotcha_fix, old.tags);
      INSERT INTO knowledge_fts(rowid, question, answer, gotcha_fix, tags)
      VALUES (new.id, new.question, new.answer, new.gotcha_fix, new.tags);
    END;

    -- Session Observations Table (Short & Mid-term Activity & Architectural Decisions)
    CREATE TABLE IF NOT EXISTS session_observations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL DEFAULT 'default',
      project_id TEXT NOT NULL DEFAULT 'global',
      type TEXT NOT NULL DEFAULT 'observation',
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      files_touched TEXT DEFAULT '[]',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_obs_project ON session_observations(project_id);
    CREATE INDEX IF NOT EXISTS idx_obs_session ON session_observations(session_id);
    CREATE INDEX IF NOT EXISTS idx_obs_created ON session_observations(created_at);

    -- Automatic file edit history (append-only, coalesced per session window)
    CREATE TABLE IF NOT EXISTS file_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL DEFAULT 'global',
      workspace TEXT NOT NULL DEFAULT '',
      session_id TEXT NOT NULL DEFAULT 'default',
      path TEXT NOT NULL,
      op TEXT NOT NULL DEFAULT 'update',
      tool TEXT,
      source TEXT NOT NULL DEFAULT 'hook',
      lines_added INTEGER NOT NULL DEFAULT 0,
      lines_removed INTEGER NOT NULL DEFAULT 0,
      old_hash TEXT,
      new_hash TEXT,
      patch TEXT,
      redacted INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      harvested_commit TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_events_project_time ON file_events(project_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_events_workspace_path ON file_events(workspace, path, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_events_session ON file_events(session_id, created_at DESC);

    -- Persistent file inventory (one row per file seen in a workspace)
    CREATE TABLE IF NOT EXISTS file_index (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL DEFAULT 'global',
      workspace TEXT NOT NULL DEFAULT '',
      path TEXT NOT NULL,
      mtime REAL NOT NULL DEFAULT 0,
      size INTEGER NOT NULL DEFAULT 0,
      hash TEXT,
      lang TEXT,
      symbol_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'clean',
      last_event_id INTEGER,
      updated_at TEXT NOT NULL,
      UNIQUE(workspace, path)
    );
    CREATE INDEX IF NOT EXISTS idx_index_project_mtime ON file_index(project_id, mtime DESC);
    CREATE INDEX IF NOT EXISTS idx_index_workspace ON file_index(workspace);

    -- Observer bookkeeping (baseline marker, retention timestamps, leader leases)
    CREATE TABLE IF NOT EXISTS observer_meta (
      key TEXT PRIMARY KEY,
      value TEXT,
      updated_at TEXT NOT NULL
    );

    -- Stable project identity per workspace root and git remote
    CREATE TABLE IF NOT EXISTS project_registry (
      root TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      remote TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_project_registry_id ON project_registry(project_id);
    CREATE INDEX IF NOT EXISTS idx_project_registry_remote ON project_registry(remote);

    -- Knowledge Graph (L3 Memory Hierarchy): Entity Nodes and Relational Edges
    CREATE TABLE IF NOT EXISTS entity_nodes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL DEFAULT 'global',
      name TEXT NOT NULL,
      entity_type TEXT NOT NULL DEFAULT 'concept',
      description TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_entity_project_name ON entity_nodes(project_id, name);

    CREATE TABLE IF NOT EXISTS entity_edges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL DEFAULT 'global',
      source_node_id INTEGER NOT NULL,
      target_node_id INTEGER NOT NULL,
      relation_type TEXT NOT NULL,
      confidence REAL DEFAULT 1.0,
      metadata TEXT DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_edges_source_target ON entity_edges(source_node_id, target_node_id);

    -- Repo Wiki Pages (Structural + Semantic Project Knowledge with FTS5)
    CREATE TABLE IF NOT EXISTS wiki_pages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL DEFAULT 'global',
      workspace TEXT NOT NULL DEFAULT '',
      slug TEXT NOT NULL,
      title TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'module',
      summary_l0 TEXT NOT NULL DEFAULT '',
      content_l1 TEXT NOT NULL DEFAULT '',
      mermaid TEXT DEFAULT '',
      source_files TEXT NOT NULL DEFAULT '[]',
      citations TEXT NOT NULL DEFAULT '[]',
      dependencies TEXT NOT NULL DEFAULT '[]',
      fingerprint TEXT NOT NULL DEFAULT '',
      stale INTEGER NOT NULL DEFAULT 0,
      stale_reason TEXT DEFAULT NULL,
      updated_by TEXT NOT NULL DEFAULT 'skeleton',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(workspace, slug)
    );
    CREATE INDEX IF NOT EXISTS idx_wiki_project ON wiki_pages(project_id, kind);
    CREATE INDEX IF NOT EXISTS idx_wiki_workspace_stale ON wiki_pages(workspace, stale);

    CREATE VIRTUAL TABLE IF NOT EXISTS wiki_fts USING fts5(
      slug,
      title,
      summary_l0,
      content_l1,
      content='wiki_pages',
      content_rowid='id'
    );

    CREATE TRIGGER IF NOT EXISTS trg_wiki_ai AFTER INSERT ON wiki_pages BEGIN
      INSERT INTO wiki_fts(rowid, slug, title, summary_l0, content_l1)
      VALUES (new.id, new.slug, new.title, new.summary_l0, new.content_l1);
    END;

    CREATE TRIGGER IF NOT EXISTS trg_wiki_ad AFTER DELETE ON wiki_pages BEGIN
      INSERT INTO wiki_fts(wiki_fts, rowid, slug, title, summary_l0, content_l1)
      VALUES ('delete', old.id, old.slug, old.title, old.summary_l0, old.content_l1);
    END;

    CREATE TRIGGER IF NOT EXISTS trg_wiki_au AFTER UPDATE ON wiki_pages BEGIN
      INSERT INTO wiki_fts(wiki_fts, rowid, slug, title, summary_l0, content_l1)
      VALUES ('delete', old.id, old.slug, old.title, old.summary_l0, old.content_l1);
      INSERT INTO wiki_fts(rowid, slug, title, summary_l0, content_l1)
      VALUES (new.id, new.slug, new.title, new.summary_l0, new.content_l1);
    END;

    CREATE TABLE IF NOT EXISTS wiki_meta (
      workspace TEXT PRIMARY KEY,
      project_id TEXT NOT NULL DEFAULT 'global',
      branch TEXT NOT NULL DEFAULT '',
      baseline_commit TEXT NOT NULL DEFAULT '',
      last_run_stage TEXT NOT NULL DEFAULT '',
      last_run_state TEXT NOT NULL DEFAULT 'idle',
      lease_id TEXT NOT NULL DEFAULT '',
      lease_expires_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    ) WITHOUT ROWID;

    CREATE TABLE IF NOT EXISTS wiki_audit (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      workspace TEXT NOT NULL,
      operation TEXT NOT NULL,
      slug TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      commit_sha TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_wiki_audit_ws ON wiki_audit(workspace, seq DESC);
  `);

  // Non-destructive migration: Ensure files_touched and temporal validity columns exist on knowledge_atoms
  try {
    const cols = db.prepare('PRAGMA table_info(knowledge_atoms);').all().map(c => c.name);
    if (!cols.includes('files_touched')) {
      db.exec("ALTER TABLE knowledge_atoms ADD COLUMN files_touched TEXT DEFAULT '[]';");
    }
    if (!cols.includes('valid_from')) {
      db.exec("ALTER TABLE knowledge_atoms ADD COLUMN valid_from TEXT;");
    }
    if (!cols.includes('valid_to')) {
      db.exec("ALTER TABLE knowledge_atoms ADD COLUMN valid_to TEXT;");
    }
    if (!cols.includes('superseded_by')) {
      db.exec("ALTER TABLE knowledge_atoms ADD COLUMN superseded_by INTEGER DEFAULT NULL;");
    }
    if (!cols.includes('compacted_into')) {
      db.exec("ALTER TABLE knowledge_atoms ADD COLUMN compacted_into INTEGER DEFAULT NULL;");
    }
  } catch {}

  // Non-destructive migration: Ensure hierarchical columns exist on wiki_pages
  try {
    const wcols = db.prepare('PRAGMA table_info(wiki_pages);').all().map(c => c.name);
    if (!wcols.includes('parent_slug')) {
      db.exec("ALTER TABLE wiki_pages ADD COLUMN parent_slug TEXT NOT NULL DEFAULT '';");
    }
    if (!wcols.includes('ordinal')) {
      db.exec("ALTER TABLE wiki_pages ADD COLUMN ordinal INTEGER NOT NULL DEFAULT 0;");
    }
  } catch {}
}

// Test suite for z-brain episodic memory engine
// Verifies first-run automatic database creation, schema setup, FTS5 sync, and progressive disclosure
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

function ok(cond, msg) {
  if (!cond) {
    console.error("FAIL:", msg);
    process.exit(1);
  }
  console.log("  ok  ", msg);
}

// 1. Isolate test with a brand new, non-existent temporary database
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "zbrain-first-run-"));
const tempDbPath = path.join(tempDir, "data", "zbrain.sqlite");

process.env.ZBRAIN_DB_PATH = tempDbPath;

console.log("z-brain: first-run auto-initialization (no existing db)");
ok(!fs.existsSync(tempDbPath), "database file does not exist initially");

const { getDb, countAtoms, closeDb, getDbStats, insertEntityNode, insertEntityEdge, queryEntityGraph, getKnowledgeBySymbol, supersedeAtom, getAtomById } = await import("../plugins/z-brain/scripts/lib/db.mjs");
const { searchKnowledge } = await import("../plugins/z-brain/scripts/lib/search.mjs");
const { harvestKnowledge } = await import("../plugins/z-brain/scripts/lib/harvest.mjs");
const { formatL0Progressive, formatDeepView } = await import("../plugins/z-brain/scripts/lib/format.mjs");
const { harvestFromGit } = await import("../plugins/z-brain/scripts/lib/git-harvester.mjs");

const db = getDb();
ok(fs.existsSync(tempDbPath), "database file created automatically on first getDb() call");
const initialCount = countAtoms(db);
ok(initialCount === 0, `fresh database starts with 0 atoms (verified: ${initialCount})`);

console.log("z-brain: schema & virtual table triggers");
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'view')").all();
const tableNames = tables.map(t => t.name);
ok(tableNames.includes("knowledge_atoms"), "knowledge_atoms table created");
ok(tableNames.includes("knowledge_fts"), "knowledge_fts virtual table created");
ok(tableNames.includes("entity_nodes"), "entity_nodes graph table created");
ok(tableNames.includes("entity_edges"), "entity_edges graph table created");

console.log("z-brain: atomic harvest & indexing");
const h1 = harvestKnowledge({
  input: "Database Deadlock | Missing index on RefId | Added composite index",
  project: "erp",
  tags: ["inventory", "db"],
  trust_level: "verified_fact",
  evidence: "build:ok"
});
ok(h1.success === true && h1.id === 1, "first atom harvested with ID #1");

const h2 = harvestKnowledge({
  input: [
    { question: "WPF async deadlock", answer: "Use ConfigureAwait(false)", tags: ["wpf"] },
    { question: "LiteSql SQLite sync", answer: "WAL mode zero lock contention", tags: ["sqlite"] }
  ],
  project: "global"
});
ok(h2.success === true && h2.count === 2, "batch harvest created 2 atoms");

ok(countAtoms(db) === 3, "total count is now 3 atoms");

console.log("z-brain: FTS5 search & progressive disclosure");
const searchRes = searchKnowledge({ query: "deadlock", project: "erp", limit: 5 });
ok(searchRes.length > 0, "FTS5 search finds deadlock atom");
ok(searchRes[0].project_id === "erp", "scoping matches erp project");

const l0 = formatL0Progressive(searchRes, "deadlock query");
ok(l0.includes("Gotcha/Fix:"), "L0 output includes Gotcha/Fix line");
ok(l0.includes("[#1]"), "L0 references atom #1");

const deep = formatDeepView(searchRes[0]);
ok(deep.includes("QUESTION / PROBLEM:"), "deep view formatted correctly");
ok(deep.includes("Added composite index"), "deep view contains fix");

console.log("z-brain: smart deduplication on harvest");
const hDup = harvestKnowledge({
  input: "Database Deadlock | Missing index on RefId | Added composite index",
  project: "erp",
  tags: ["inventory", "db", "verified"],
  trust_level: "verified_fact",
  evidence: "test:passed"
});
ok(hDup.deduplicated === true, "atom with identical question was deduplicated");
ok(hDup.id === 1, "deduplicated atom retained existing ID #1");
ok(countAtoms(db) === 3, "total atom count did not inflate (still 3)");

console.log("z-brain: rich stats & tag aggregation");
const stats = getDbStats(db);
ok(stats.total === 3, "getDbStats total matches count");
ok(stats.trust.verified_fact === 1, "verified_fact count matches");
ok(stats.topTags.some(t => t.tag === "inventory"), "topTags aggregates inventory tag");

console.log("z-brain: enhanced search with compound words & tags");
const compSearch = searchKnowledge({ query: "dead-lock", tags: ["inventory"], project: "erp" });
ok(compSearch.length > 0, "finds deadlock with hyphenated dead-lock query");
ok(compSearch[0].tags.includes("inventory"), "matches inventory tag");

console.log("z-brain: session observations & timeline (claude-mem inspired)");
const { insertObservation, getRecentObservations, getKnowledgeByFile } = await import("../plugins/z-brain/scripts/lib/db.mjs");
const { formatTerminalTable, formatTimeline, formatFileKnowledge } = await import("../plugins/z-brain/scripts/lib/format.mjs");

const obsId = insertObservation(db, {
  session_id: "sess-01",
  project_id: "erp",
  type: "decision",
  title: "Adopted in-terminal dashboard instead of separate Web UI",
  summary: "Eliminates persistent background daemon overhead and port collisions",
  files_touched: ["src/OrderService.cs", "scripts/cli.mjs"]
});
ok(obsId === 1, "observation inserted with ID #1");

const recentObs = getRecentObservations(db, { project: "erp", limit: 5 });
ok(recentObs.length === 1, "found 1 recent observation for erp");
ok(recentObs[0].title.includes("in-terminal dashboard"), "observation title preserved");

const timelineStr = formatTimeline(recentObs);
ok(timelineStr.includes("[decision]"), "timeline format contains type tag");

console.log("z-brain: file-centric intelligence lookup");
const fileRes = getKnowledgeByFile(db, "OrderService.cs");
ok(fileRes.observations.length === 1, "found 1 observation associated with OrderService.cs");

const fileView = formatFileKnowledge("OrderService.cs", fileRes.atoms, fileRes.observations);
ok(fileView.includes("OrderService.cs"), "file knowledge output contains target file name");

console.log("z-brain: ERP synonym expansion & git auto-harvest (v1.1.0)");
// Test ERP synonym expansion: Query "tồn kho" matches inventory atom
const erpSearchRes = searchKnowledge({ query: "tồn kho", project: "erp" });
ok(erpSearchRes.length > 0, "ERP synonym 'tồn kho' matched inventory atom");

// Test git auto-harvest
const gitHarvestRes = harvestFromGit(db, { cwd: process.cwd(), commit: "HEAD" });
ok(gitHarvestRes.success, "harvestFromGit extracted atom from recent commit");
ok(Boolean(gitHarvestRes.atom.id), "harvested atom received database ID");
ok(gitHarvestRes.atom.tags.includes("auto_harvest"), "harvested atom has auto_harvest tag");

console.log("z-brain: knowledge graph (L3) & temporal validity (v1.1.0)");
const node1 = insertEntityNode(db, { project_id: "erp", name: "OrderService", entity_type: "service" });
const node2 = insertEntityNode(db, { project_id: "erp", name: "InventoryLedger", entity_type: "database_table" });
ok(node1 > 0 && node2 > 0, "inserted entity nodes into knowledge graph");

const edgeId = insertEntityEdge(db, {
  project_id: "erp",
  source_node_id: node1,
  target_node_id: node2,
  relation_type: "mutates_stock",
  confidence: 0.95
});
ok(edgeId > 0, "inserted relational edge into knowledge graph");

const graphRes = queryEntityGraph(db, { project: "erp", name: "OrderService" });
ok(graphRes.length === 1, "found 1 edge connected to OrderService");
ok(graphRes[0].relation_type === "mutates_stock", "graph edge contains correct relation type");
ok(graphRes[0].target_name === "InventoryLedger", "graph edge correctly resolves target entity name");

// Graphify Relational Code Gotchas lookup
const symKnowledge = getKnowledgeBySymbol(db, "OrderService", { project: "erp" });
ok(symKnowledge.symbol === "OrderService", "relational symbol name matches");
ok(symKnowledge.edges.length >= 1, "found relational graph edges for OrderService");
ok(symKnowledge.edges[0].target_name === "InventoryLedger", "relational edge links to InventoryLedger");

// Test temporal supersede & search exclusion
ok(supersedeAtom(db, 1, 2) === true, "atom #1 marked as superseded by atom #2");
const atom1 = getAtomById(db, 1);
ok(atom1.superseded_by === 2, "atom #1 superseded_by points to atom #2");
ok(Boolean(atom1.valid_to), "atom #1 valid_to timestamp is set");

const activeDeadlockSearch = searchKnowledge({ query: "Database Deadlock RefId", project: "erp", limit: 5 });
ok(!activeDeadlockSearch.some(r => r.id === 1), "superseded atom #1 is excluded from searchKnowledge by default");
const withSupersededSearch = searchKnowledge({ query: "Database Deadlock RefId", project: "erp", limit: 5, includeSuperseded: true });
ok(withSupersededSearch.some(r => r.id === 1), "superseded atom #1 is returned when includeSuperseded: true");

console.log("z-brain: generational compaction & supersede reason");
const { compactKnowledge, supersedeAtom: compactSupersede } = await import("../plugins/z-brain/scripts/lib/compaction.mjs");
const { insertAtom } = await import("../plugins/z-brain/scripts/lib/db.mjs");

const c1 = insertAtom(db, {
  project_id: "compaction-proj",
  question: "SQLite WAL lock contention during concurrent agent writes",
  answer: "Two agents write without busy_timeout",
  gotcha_fix: "Set PRAGMA busy_timeout = 8000 and keep transactions short",
  tags: ["sqlite", "concurrency", "wal"]
});
const c2 = insertAtom(db, {
  project_id: "compaction-proj",
  question: "SQLITE_BUSY error when two processes write simultaneously in WAL mode",
  answer: "Concurrent writers hit write lock without retry",
  gotcha_fix: "Use WAL mode with busy_timeout and jittered retry",
  tags: ["sqlite", "concurrency", "wal"]
});
const c3 = insertAtom(db, {
  project_id: "compaction-proj",
  question: "Concurrent SQLite WAL writes fail with database is locked",
  answer: "Missing busy timeout on concurrent connection",
  gotcha_fix: "Configure busy_timeout and batch writes inside WAL transaction",
  tags: ["sqlite", "concurrency", "wal"]
});
const cUnrelated = insertAtom(db, {
  project_id: "compaction-proj",
  question: "WPF DPI scaling blurs toolbar icons on 150% monitor",
  answer: "AutoScaleMode set to Font instead of Dpi",
  gotcha_fix: "Set AutoScaleMode.Dpi and per-monitor manifest",
  tags: ["wpf", "dpi"]
});

const supRes = compactSupersede(db, c1, c2, "consolidated test");
ok(supRes.success === true && supRes.oldAtomId === c1 && supRes.newAtomId === c2, "compaction supersedeAtom updates with reason");
const c1AfterSup = getAtomById(db, c1);
ok(c1AfterSup.superseded_by === c2 && c1AfterSup.evidence.some(e => e.includes("consolidated test")), "supersede reason persisted in evidence");

// Restore c1 to active so compaction clusters all 3 SQLite WAL atoms
db.prepare("UPDATE knowledge_atoms SET superseded_by = NULL, valid_to = NULL WHERE id = ?").run(c1);

const dryPreview = compactKnowledge({ db, project: "compaction-proj", minClusterSize: 3, dryRun: true });
ok(dryPreview.dryRun === true && dryPreview.clustersFound === 1, "dryRun detects 1 cluster");
ok(dryPreview.atomsCompacted === 3 && dryPreview.canonicalCreated === 0, "dryRun reports 3 candidate atoms without creating canonical");
ok(getAtomById(db, c1).superseded_by === null && getAtomById(db, c1).compacted_into === null, "dryRun leaves source atoms untouched");

const compactRes = compactKnowledge({ db, project: "compaction-proj", minClusterSize: 3, dryRun: false });
ok(compactRes.clustersFound === 1 && compactRes.canonicalCreated === 1 && compactRes.atomsCompacted === 3, "compaction creates 1 canonical block from 3 atoms");
const canonicalId = compactRes.clusters[0].canonicalId;
ok(Number.isInteger(canonicalId) && canonicalId > 0, "canonical atom received valid ID");
const canonicalAtom = getAtomById(db, canonicalId);
ok(canonicalAtom.trust_level === "verified_fact" && canonicalAtom.category === "canonical_block", "canonical atom is verified_fact canonical_block");
for (const srcId of [c1, c2, c3]) {
  const src = getAtomById(db, srcId);
  ok(src.superseded_by === canonicalId && src.compacted_into === canonicalId, `source atom #${srcId} marked superseded_by and compacted_into #${canonicalId}`);
}
const unrelatedAfter = getAtomById(db, cUnrelated);
ok(unrelatedAfter.superseded_by === null && unrelatedAfter.compacted_into === null, "unrelated WPF atom was not compacted");

const postCompactSearch = searchKnowledge({ query: "SQLite WAL concurrent write lock", project: "compaction-proj", limit: 5 });
ok(postCompactSearch.some(r => r.id === canonicalId), "searchKnowledge returns consolidated canonical atom");
ok(!postCompactSearch.some(r => [c1, c2, c3].includes(r.id)), "searchKnowledge excludes compacted source atoms");

const secondCompact = compactKnowledge({ db, project: "compaction-proj", minClusterSize: 3, dryRun: false });
ok(secondCompact.clustersFound === 0 && secondCompact.canonicalCreated === 0, "compaction is idempotent on already-compacted atoms");

console.log("z-brain: RRF hybrid fusion (lexical + semantic lists)");
const { sanitizeFtsQuery } = await import("../plugins/z-brain/scripts/lib/search.mjs");
const RRF_PROJECT = "rrf-proj";
// Noisy distractors: each shares exactly one prefix token ("hang*" or "collection*") with the query
// but carries none of the query's engineering concepts (UI freeze, list virtualization).
const rrfDistractorQuestions = [
  "Hangar maintenance report exports blank columns",
  "Hanger SKU codes imported with leading zeros",
  "Hangtag barcode labels print upside down",
  "Collections module emails overdue reminders twice",
  "Collections agent dashboard shows wrong currency",
  "Debt collections export misses customer phone numbers",
];
const rrfDistractorIds = rrfDistractorQuestions.map((question) => insertAtom(db, {
  project_id: RRF_PROJECT,
  question,
  answer: "Unrelated business workflow defect",
  gotcha_fix: "Fix the export mapping",
  tags: ["noise"]
}));
// Paraphrase target: zero FTS5 token overlap with the query, strong bilingual concept alignment.
const rrfTargetId = insertAtom(db, {
  project_id: RRF_PROJECT,
  trust_level: "verified_fact",
  question: "WPF window freezes when binding a large ObservableCollection",
  answer: "ItemsControl renders every row because virtualization is off",
  gotcha_fix: "Enable VirtualizingStackPanel row virtualization",
  tags: ["wpf"]
});
const rrfQuery = "hang collection";
const rawFtsRows = db.prepare(
  `SELECT a.id FROM knowledge_fts f JOIN knowledge_atoms a ON a.id = f.rowid
   WHERE knowledge_fts MATCH ? AND a.project_id = ? AND a.superseded_by IS NULL ORDER BY f.rank ASC`
).all(sanitizeFtsQuery(rrfQuery), RRF_PROJECT).map((r) => r.id);
ok(rawFtsRows.length >= 5, `precondition: raw FTS5 returns >= limit noisy rows (${rawFtsRows.length})`);
ok(!rawFtsRows.includes(rrfTargetId), "precondition: paraphrase target is absent from raw FTS5 results");

const rrfRes = searchKnowledge({ query: rrfQuery, project: RRF_PROJECT, includeGlobal: false, limit: 5 });
ok(rrfRes.length > 0 && rrfRes[0].id === rrfTargetId, `strong paraphrase match outranks noisy single-term lexical distractors (top: #${rrfRes[0]?.id})`);
ok(rrfRes.filter((r) => rrfDistractorIds.includes(r.id)).every((r) => r.score < rrfRes[0].score), "every lexical distractor scores below the paraphrase target");

const exactRes = searchKnowledge({ query: "Hangar maintenance report exports blank columns", project: RRF_PROJECT, includeGlobal: false, limit: 5 });
ok(exactRes[0]?.id === rrfDistractorIds[0], "exact lexical query still ranks its atom #1");
const exactTargetRes = searchKnowledge({ query: "WPF window freezes when binding a large ObservableCollection", project: RRF_PROJECT, includeGlobal: false, limit: 5 });
ok(exactTargetRes[0]?.id === rrfTargetId, "exact question of the paraphrase target ranks #1");

// superseded_by filtering stays intact on the semantic list
const rrfOldId = insertAtom(db, {
  project_id: RRF_PROJECT,
  question: "WPF list freezes when the ObservableCollection grows large",
  answer: "No UI virtualization on the items panel",
  gotcha_fix: "Turn on virtualization",
  tags: ["wpf"]
});
ok(supersedeAtom(db, rrfOldId, rrfTargetId) === true, "older paraphrase atom superseded by the target");
const rrfActive = searchKnowledge({ query: rrfQuery, project: RRF_PROJECT, includeGlobal: false, limit: 10 });
ok(!rrfActive.some((r) => r.id === rrfOldId), "superseded atom is excluded from fused results by default");
const rrfWithSuperseded = searchKnowledge({ query: rrfQuery, project: RRF_PROJECT, includeGlobal: false, limit: 10, includeSuperseded: true });
ok(rrfWithSuperseded.some((r) => r.id === rrfOldId), "superseded atom returns through the semantic list when includeSuperseded: true");

// project scoping stays intact on the semantic list
const rrfOtherProjectId = insertAtom(db, {
  project_id: "rrf-other-proj",
  trust_level: "verified_fact",
  question: "WPF grid hangs while the ObservableCollection reloads",
  answer: "Collection change storm without virtualization",
  gotcha_fix: "Enable virtualization and batch collection updates",
  tags: ["wpf"]
});
const rrfScoped = searchKnowledge({ query: rrfQuery, project: RRF_PROJECT, limit: 10 });
ok(!rrfScoped.some((r) => r.id === rrfOtherProjectId), "atom from another project never leaks into fused results");
ok(rrfScoped.every((r) => r.project_id === RRF_PROJECT || r.project_id === "global" || r.scope === "global"), "fused results respect project + global scope");
const rrfStrict = searchKnowledge({ query: rrfQuery, project: RRF_PROJECT, includeGlobal: false, limit: 10 });
ok(rrfStrict.every((r) => r.project_id === RRF_PROJECT), "includeGlobal: false keeps fused results inside the project");

// Cleanup
closeDb();
fs.rmSync(tempDir, { recursive: true, force: true });

console.log("\nall z-brain tests passed (first-run auto-init verified)");

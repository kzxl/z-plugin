// bench/vector-index-measure.mjs must count the real corpus: a silent 0 once kept the roadmap gate on "defer" forever.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'z-vector-measure-'));
process.env.ZBRAIN_DB_PATH = path.join(tmp, 'brain.sqlite');
const { countAtoms, recommend } = await import('../bench/vector-index-measure.mjs');
const { getDb, closeDb } = await import('../plugins/z-brain/scripts/lib/db.mjs');

try {
  assert.throws(() => countAtoms(path.join(tmp, 'missing.sqlite')), 'a missing database is an error, not an empty corpus');

  const db = getDb();
  const now = new Date().toISOString();
  const add = db.prepare("INSERT INTO knowledge_atoms (question, answer, created_at, updated_at, superseded_by) VALUES (?, ?, ?, ?, ?)");
  add.run('q1', 'a1', now, now, null);
  add.run('q2', 'a2', now, now, null);
  add.run('q3', 'a3', now, now, 1);
  assert.equal(countAtoms(process.env.ZBRAIN_DB_PATH), 2, 'counts live atoms in the real z-brain schema');

  assert.equal(recommend(4999, 50).recommendation, 'defer');
  assert.equal(recommend(5000, 95).recommendation, 'defer');
  assert.equal(recommend(5000, 80).recommendation, 'implement');
  console.log('vector-measure-test: ok');
} finally {
  closeDb();
  fs.rmSync(tmp, { recursive: true, force: true });
}

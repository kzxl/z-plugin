#!/usr/bin/env node
/**
 * Part F gate: measure whether an optional ONNX vector index is warranted.
 * Reports atom count (+ paraphrase recall from bench/RETRIEVAL.md when present).
 * Writes bench/VECTOR-INDEX.md with recommendation implement|defer; exits 1 when the corpus cannot be read.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ATOM_THRESHOLD = 5000;

function resolveBrainDb() {
  const home = os.homedir();
  const candidates = [
    process.env.ZBRAIN_DB_PATH,
    path.join(home, ".z-plugin", "brain.sqlite"),
    path.join(home, ".z-plugin", "zbrain.sqlite"),
  ].filter(Boolean);
  for (const p of candidates) if (fs.existsSync(p)) return p;
  return null;
}

/** Live atoms only: superseded and compacted ones are not searched. Throws when the corpus cannot be read. */
export function countAtoms(dbPath) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const row = db
      .prepare("SELECT COUNT(*) AS c FROM knowledge_atoms WHERE superseded_by IS NULL AND compacted_into IS NULL")
      .get();
    return Number(row.c);
  } finally {
    db.close();
  }
}

/** Implement only on a large corpus with a measured paraphrase gap (plan Part F). */
export function recommend(atoms, paraphraseRecall5) {
  const largeCorpus = atoms >= ATOM_THRESHOLD;
  const recallGap = paraphraseRecall5 != null && paraphraseRecall5 < 90;
  if (largeCorpus && recallGap) {
    return {
      recommendation: "implement",
      rationale: `Corpus ≥${ATOM_THRESHOLD} with paraphrase recall@5=${paraphraseRecall5}% < 90; optional ONNX INT8 embedding is warranted.`,
    };
  }
  if (!largeCorpus) {
    return { recommendation: "defer", rationale: `Corpus ${atoms} < ${ATOM_THRESHOLD}; keep FTS5+trigram default (ONNX deferred).` };
  }
  return {
    recommendation: "defer",
    rationale:
      paraphraseRecall5 == null
        ? "Corpus large but paraphrase recall is unmeasured; run eval:retrieval first."
        : `Corpus large but paraphrase recall@5=${paraphraseRecall5}% is healthy; keep FTS5+trigram default.`,
  };
}

function main() {
  const dbPath = resolveBrainDb();
  if (!dbPath) throw new Error("z-brain database not found; set ZBRAIN_DB_PATH.");
  const atoms = countAtoms(dbPath);

  let paraphraseRecall5 = null;
  const retrievalMd = path.join(root, "bench", "RETRIEVAL.md");
  if (fs.existsSync(retrievalMd)) {
    const text = fs.readFileSync(retrievalMd, "utf8");
    // Prefer the hybrid row under the Paraphrase section (markdown table).
    const para = text.split(/##\s+Paraphrase/i)[1] || "";
    const hybridRow = para.match(/^\|\s*hybrid[^\n]*$/im);
    if (hybridRow) {
      const cols = hybridRow[0].split("|").map((c) => c.trim()).filter(Boolean);
      // Hit@1 Hit@3 Hit@5 Recall@5 ...
      const recallCell = cols[4] || "";
      const n = Number(String(recallCell).replace(/%/g, ""));
      if (Number.isFinite(n)) paraphraseRecall5 = n;
    }
  }

  const report = { atoms, atomThreshold: ATOM_THRESHOLD, paraphraseRecall5, ...recommend(atoms, paraphraseRecall5) };
  console.log(JSON.stringify(report, null, 2));
  fs.writeFileSync(
    path.join(root, "bench", "VECTOR-INDEX.md"),
    `# Vector index readiness\n\n\`\`\`json\n${JSON.stringify(report, null, 2)}\n\`\`\`\n`
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error(err);
    process.exit(1);
  }
}

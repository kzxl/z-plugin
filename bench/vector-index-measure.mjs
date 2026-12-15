#!/usr/bin/env node
/**
 * Part F gate: measure whether an optional ONNX vector index is warranted.
 * Reports atom count (+ paraphrase recall from bench/RETRIEVAL.md when present).
 * Always exits 0; writes bench/VECTOR-INDEX.md with recommendation implement|defer.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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

async function main() {
  const { DatabaseSync } = await import("node:sqlite");
  const dbPath = resolveBrainDb();
  let atoms = 0;
  if (dbPath) {
    try {
      const db = new DatabaseSync(dbPath, { readOnly: true });
      const row = db.prepare("SELECT COUNT(*) AS c FROM knowledge").get();
      atoms = Number(row?.c || 0);
      db.close();
    } catch {}
  }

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

  // Implement only on a large corpus with a measured paraphrase gap (plan Part F).
  // Small/empty DBs never unlock ONNX even if RETRIEVAL.md parses a low recall figure.
  const largeCorpus = atoms >= ATOM_THRESHOLD;
  const recallGap = paraphraseRecall5 != null && paraphraseRecall5 < 90;
  const recommendation = largeCorpus && recallGap ? "implement" : "defer";

  const report = {
    atoms,
    atomThreshold: ATOM_THRESHOLD,
    paraphraseRecall5,
    recommendation,
    rationale:
      recommendation === "defer"
        ? !largeCorpus
          ? `Corpus ${atoms} < ${ATOM_THRESHOLD}; keep FTS5+trigram default (ONNX deferred).`
          : `Corpus large but paraphrase recall@5=${paraphraseRecall5}% is healthy; keep FTS5+trigram default.`
        : `Corpus ≥${ATOM_THRESHOLD} with paraphrase recall@5=${paraphraseRecall5}% < 90; optional ONNX INT8 embedding is warranted.`,
  };
  console.log(JSON.stringify(report, null, 2));
  fs.writeFileSync(
    path.join(root, "bench", "VECTOR-INDEX.md"),
    `# Vector index readiness\n\n\`\`\`json\n${JSON.stringify(report, null, 2)}\n\`\`\`\n`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

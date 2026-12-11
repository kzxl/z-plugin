#!/usr/bin/env node
// Runs the z-probe advisor pipeline on a folder, offline (no LLM):
//   surface (archetypes + UI/backend signals) -> branch (proposals seeded from signals)
//   -> challenge (stand-in skeptic) -> testplan (bounded proposal matrix)
// Usage:
//   node bench/advisor-demo.mjs <dir> [--max 5] [--json] [--dna <path>] [--expect-absent SIGNAL_ID[,SIGNAL_ID]]
// `--expect-absent` exits 1 when any listed signal is still present: a deterministic verify command for
// accepted UI/API proposals ("MODAL_FILTER_BOTTLENECK is gone").
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const probeLib = (name) => pathToFileURL(path.join(root, "plugins", "z-probe", "scripts", "lib", name)).href;

const SOURCE_EXT = /\.(html|htm|mjs|cjs|js|ts|tsx|jsx|cs|py|java|go|sql|vue|xaml)$/i;
const SKIP_DIR = new Set(["node_modules", ".git", ".z-probe", "dist", "build"]);
const TEST_FILE = /\.(test|spec)\.[a-z]+$/i;

export function listSourceFiles(dir) {
  const out = [];
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || SKIP_DIR.has(entry.name)) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (SOURCE_EXT.test(entry.name) && !TEST_FILE.test(entry.name)) {
        out.push(path.relative(dir, full).replace(/\\/g, "/"));
      }
    }
  };
  walk(dir);
  return out.sort();
}

/**
 * One full advisor pass. `dnaPath` carries what the user accepted/rejected before; pass a fresh path for a cold start.
 * @returns {Promise<{ sessionId, files, surface, hypotheses, plan, engine }>} caller must call engine.close()
 */
export async function runAdvisorPass({ dir, files, dnaPath, dbPath, maxProposals = 5, prompt }) {
  const { createProbeEngine } = await import(probeLib("probe-engine.mjs"));
  const { signalsToHypotheses } = await import(probeLib("advisor-engine.mjs"));
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "z-advisor-"));
  process.env.ZPROBE_DB_PATH = dbPath || path.join(workDir, "probe.sqlite");
  const engine = createProbeEngine({ cwd: dir, dnaPath: dnaPath || path.join(workDir, "dna.sqlite") });
  const targetFiles = files || listSourceFiles(dir);

  const surface = await engine.surface({
    mode: "advisor",
    cwd: dir,
    files: targetFiles,
    prompt: prompt || "Review this order entry feature for UX and API ergonomics",
    skip_craft_lint: true,
  });
  const signals = [...(surface.ui_signals || []), ...(surface.backend_signals || [])];
  const hypotheses = signalsToHypotheses(signals);
  const branch = engine.branch({ session_id: surface.session_id, hypotheses });
  engine.challenge({ session_id: surface.session_id, action: "prepare" });
  engine.challenge({
    session_id: surface.session_id,
    action: "verdict",
    verdicts: (branch.accepted || []).map((n) => ({
      node_id: n.node_id,
      verdict: "SUPPORTED",
      skeptic_notes: "Offline stand-in: signal is a deterministic FACT anchored in code.",
    })),
  });
  const plan = engine.testplan({ session_id: surface.session_id, format: "markdown", max_proposals: maxProposals });
  return { sessionId: surface.session_id, files: targetFiles, surface, signals, hypotheses, branch, plan, engine, workDir };
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : null;
  };
  const dir = args.find((a) => !a.startsWith("--") && (args.indexOf(a) === 0 || !args[args.indexOf(a) - 1]?.startsWith("--")));
  if (!dir) {
    console.error("Usage: node bench/advisor-demo.mjs <dir> [--max 5] [--json] [--dna <path>] [--expect-absent ID,ID]");
    process.exit(2);
  }
  const absDir = path.resolve(dir);
  const expectAbsent = (flag("--expect-absent") || "").split(",").map((s) => s.trim()).filter(Boolean);

  const pass = await runAdvisorPass({
    dir: absDir,
    dnaPath: flag("--dna") || undefined,
    maxProposals: Number(flag("--max")) || 5,
  });
  try {
    const present = new Set(pass.signals.map((s) => s.signal_id));
    if (expectAbsent.length) {
      const still = expectAbsent.filter((id) => present.has(id));
      if (still.length) {
        console.error(`advisor-demo: signal(s) still present: ${still.join(", ")}`);
        for (const s of pass.signals.filter((x) => still.includes(x.signal_id))) console.error(`  ${s.signal_id} @ ${s.source_ref}`);
        process.exitCode = 1;
      } else {
        console.log(`advisor-demo: OK, absent: ${expectAbsent.join(", ")}`);
      }
      return;
    }
    if (args.includes("--json")) {
      console.log(JSON.stringify({ archetypes: pass.surface.detected_archetypes, signals: pass.signals, plan: pass.plan }, null, 2));
      return;
    }
    console.log(`Files: ${pass.files.join(", ")}`);
    console.log(
      `Archetypes: ${pass.surface.detected_archetypes.map((a) => `${a.archetype}(${a.confidence})`).join(", ")}`
    );
    console.log(`Signals (${pass.signals.length}): ${[...present].join(", ") || "none"}\n`);
    console.log(pass.plan.markdown);
  } finally {
    pass.engine.close();
    fs.rmSync(pass.workDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

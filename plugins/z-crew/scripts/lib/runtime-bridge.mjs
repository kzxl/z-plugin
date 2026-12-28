import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { loadCapability, loadRuntimeModule } from './capability-loader.mjs';

export const ALLOWED_PRE_REVIEW_GATES = Object.freeze(['z-gate', 'z-craft', 'z-probe']);
const ALLOWED_GATES_SET = new Set(ALLOWED_PRE_REVIEW_GATES);
const UI_FILE_RE = /\.(html|htm|css|scss|jsx|tsx|vue|svelte|xaml|cs)$/i;
const MAX_PROBE_ANCHORS = 3;

export function validateGatesList(gates, source = 'gates') {
  if (gates === undefined) return [];
  if (!Array.isArray(gates)) {
    throw new Error(`Invalid ${source}: expected an array containing only ${ALLOWED_PRE_REVIEW_GATES.join(', ')}.`);
  }
  const seen = new Set();
  const out = [];
  for (const raw of gates) {
    if (typeof raw !== 'string' || !ALLOWED_GATES_SET.has(raw.trim())) {
      throw new Error(
        `Invalid ${source} entry '${String(raw)}'. Allowed gates: ${ALLOWED_PRE_REVIEW_GATES.join(', ')}.`,
      );
    }
    const clean = raw.trim();
    if (!seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

function listUntrackedPaths(worktreePath) {
  try {
    const out = execFileSync('git', ['-c', 'core.quotepath=off', 'ls-files', '--others', '--exclude-standard', '-z'], {
      cwd: worktreePath,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000,
    });
    return new Set(out.split('\0').filter(Boolean).map((p) => p.replaceAll('\\', '/')));
  } catch {
    return new Set();
  }
}

export async function runPreReviewGates({
  worktreePath,
  baseRef = null,
  diffText = '',
  changedFiles = [],
  treeHash = null,
  gates = [],
  commitMessage = '',
} = {}) {
  const validated = validateGatesList(gates);
  const results = [];

  for (const gate of validated) {
    if (gate === 'z-gate') {
      const gateMod = await loadCapability('capability:quality-gate', {
        from: import.meta.url,
        module: 'scripts/lib/nev-auditor.mjs',
      });
      if (!gateMod || typeof gateMod.auditDiff !== 'function') {
        results.push({
          gate: 'z-gate',
          status: 'skipped',
          findingsCount: 0,
          summary: 'z-gate plugin not available.',
          findings: [],
        });
        continue;
      }
      const audit = gateMod.auditDiff({ diff: diffText, commitMessage, cwd: worktreePath });
      results.push({
        gate: 'z-gate',
        status: audit.passed ? 'pass' : 'fail',
        findingsCount: audit.warnings.length,
        summary: audit.summary,
        findings: audit.warnings.slice(0, 10),
      });
      continue;
    }

    if (gate === 'z-craft') {
      const uiChanged = changedFiles
        .map((f) => String(f || '').replaceAll('\\', '/'))
        .filter((f) => UI_FILE_RE.test(f));
      if (uiChanged.length === 0) {
        results.push({
          gate: 'z-craft',
          status: 'skipped',
          findingsCount: 0,
          summary: 'No UI files changed.',
          findings: [],
        });
        continue;
      }
      const craftMod = await loadCapability('capability:ui-craftsmanship', { from: import.meta.url });
      if (!craftMod || typeof craftMod.lintDiff !== 'function') {
        results.push({
          gate: 'z-craft',
          status: 'skipped',
          findingsCount: 0,
          summary: 'z-craft plugin not available.',
          findings: [],
        });
        continue;
      }

      const diffReport = craftMod.lintDiff(worktreePath, {
        repoPath: worktreePath,
        ...(baseRef ? { baseRef } : {}),
      });
      let errorCount = diffReport.errorCount || 0;
      const seenFiles = new Set((diffReport.files || []).map((f) => String(f.file || '').replaceAll('\\', '/')));
      const findings = [];
      for (const f of diffReport.files || []) {
        for (const v of f.violations || []) {
          if (v.severity === 'error' && findings.length < 10) {
            findings.push(`${f.file}:${v.line || '?'} [${v.ruleId}] ${v.message}`);
          }
        }
      }

      // Check newly created untracked UI files that git diff omits.
      if (typeof craftMod.lintUiFiles === 'function') {
        const untracked = listUntrackedPaths(worktreePath);
        const untrackedUiAbs = uiChanged
          .filter((rel) => untracked.has(rel) && !seenFiles.has(rel))
          .map((rel) => path.join(worktreePath, rel))
          .filter((abs) => fs.existsSync(abs));
        if (untrackedUiAbs.length > 0) {
          const extraReports = craftMod.lintUiFiles(untrackedUiAbs, worktreePath);
          for (const rep of extraReports || []) {
            errorCount += rep.errorCount || 0;
            for (const v of rep.violations || []) {
              if (v.severity === 'error' && findings.length < 10) {
                findings.push(`${rep.file}:${v.line || '?'} [${v.ruleId}] ${v.message}`);
              }
            }
          }
        }
      }

      results.push({
        gate: 'z-craft',
        status: errorCount === 0 ? 'pass' : 'fail',
        findingsCount: errorCount,
        summary:
          errorCount === 0
            ? `z-craft passed (${uiChanged.length} UI file(s) checked).`
            : `z-craft reported ${errorCount} error(s) across changed UI files.`,
        findings,
      });
      continue;
    }

    if (gate === 'z-probe') {
      if (changedFiles.length === 0 && !String(diffText || '').trim()) {
        results.push({
          gate: 'z-probe',
          status: 'skipped',
          advisory: true,
          findingsCount: 0,
          summary: 'No changed files to probe.',
          findings: [],
          anchors: [],
        });
        continue;
      }
      const [scannerMod, quickMod] = await Promise.all([
        loadCapability('capability:risk-exploration', { from: import.meta.url }),
        loadCapability('capability:risk-exploration', { from: import.meta.url, module: 'scripts/lib/quick-probe.mjs' }),
      ]);
      if (
        !scannerMod ||
        typeof scannerMod.scanSurface !== 'function' ||
        !quickMod ||
        typeof quickMod.buildQuickReport !== 'function' ||
        typeof quickMod.detectVerificationRoute !== 'function'
      ) {
        results.push({
          gate: 'z-probe',
          status: 'skipped',
          advisory: true,
          findingsCount: 0,
          summary: 'z-probe plugin not available.',
          findings: [],
          anchors: [],
        });
        continue;
      }
      try {
        const scan = await scannerMod.scanSurface({
          cwd: worktreePath,
          diff: diffText,
          files: changedFiles,
          prompt: commitMessage,
          deep: false,
        });
        const route = quickMod.detectVerificationRoute(
          worktreePath,
          scan.target_files || changedFiles,
          scan.framework || '',
        );
        const report = quickMod.buildQuickReport(scan, route);
        const topRisks = (report.risks || []).slice(0, MAX_PROBE_ANCHORS);
        const anchors = topRisks.map((r) => ({
          axis: r.axis,
          patternId: r.pattern_id || null,
          sourceRef: r.source_ref,
          symbol: r.symbol || null,
          evidence: r.evidence || '',
          failureTrigger: r.failure_trigger || '',
          expectedRedSignal: r.expected_red_signal || '',
        }));
        const findings = anchors.map((a) => {
          const tag = a.patternId || a.axis;
          const ev = a.evidence ? ` ${a.evidence}` : '';
          return `${a.sourceRef} [${tag}]${ev} — Verify: ${a.failureTrigger}`;
        });
        results.push({
          gate: 'z-probe',
          status: anchors.length > 0 ? 'advisory' : 'pass',
          advisory: true,
          findingsCount: anchors.length,
          summary:
            anchors.length > 0
              ? `z-probe flagged ${anchors.length} advisory risk anchor(s) to verify.`
              : 'z-probe found no ranked risk anchors.',
          findings,
          anchors,
        });
      } catch {
        results.push({
          gate: 'z-probe',
          status: 'skipped',
          advisory: true,
          findingsCount: 0,
          summary: 'z-probe scan skipped due to error.',
          findings: [],
          anchors: [],
        });
      }
    }
  }

  return {
    passed: results.every((r) => r.status !== 'fail'),
    treeHash,
    checkedAt: new Date().toISOString(),
    results,
  };
}

export async function buildEnrichedContext({
  repoPath,
  prompt,
  allowedFiles = [],
  maxChars = 2400,
} = {}) {
  if (!repoPath || !prompt || typeof prompt !== 'string') return null;
  try {
    const orch = await loadRuntimeModule('orchestrator.mjs', { from: import.meta.url });
    if (!orch || typeof orch.orchestrateTask !== 'function') return null;
    const cap = Math.max(200, Math.min(Number(maxChars) || 2400, 4000));
    const targetFile = Array.isArray(allowedFiles) && allowedFiles.length > 0 ? allowedFiles[0] : null;
    const res = await orch.orchestrateTask(prompt, {
      cwd: repoPath,
      targetFile,
      budget: cap,
    });
    const text = String(res?.briefMarkdown || '').trim();
    if (!text) return null;
    if (text.length <= cap) return text;
    return `${text.slice(0, Math.max(0, cap - 18)).trimEnd()}\n... [truncated]`;
  } catch {
    return null;
  }
}

export async function selectSkillsForTask({
  repoPath,
  prompt,
  title = '',
  role = '',
  allowedFiles = [],
  skills = 'auto',
  maxSkills = 3,
  maxTokens = 550,
} = {}) {
  if (skills === false || skills === 'off') return null;
  if (!prompt || typeof prompt !== 'string') return null;
  try {
    const skillMod = await loadCapability('capability:skill-router', { from: import.meta.url });
    if (!skillMod || typeof skillMod.selectSkills !== 'function') return null;
    const explicitSkills = Array.isArray(skills) ? skills : null;
    const res = skillMod.selectSkills({
      prompt,
      title,
      role,
      allowedFiles,
      repoPath,
      maxSkills,
      maxTokens,
      explicitSkills,
    });
    if (!res || !Array.isArray(res.selected) || res.selected.length === 0 || !res.briefMarkdown) {
      return null;
    }
    return {
      selected: res.selected,
      compositionSummary: res.compositionSummary || null,
      skippedOverlaps: res.skippedOverlaps || [],
      totalTokens: res.totalTokens,
      briefMarkdown: res.briefMarkdown,
      latencyMs: res.latencyMs,
    };
  } catch {
    return null;
  }
}

export async function recordSkillsOutcome({
  skillIds = [],
  skillVersions = null,
  jobId = null,
  repoPath = '',
  role = '',
  allowedFiles = [],
  passed = false,
  verifyExitCode = null,
  tokensUsed = null,
  selectionMode = 'auto',
  errorKind = null,
  dbPath = null,
} = {}) {
  if (!Array.isArray(skillIds) || skillIds.length === 0) return null;
  try {
    const skillMod = await loadCapability('capability:skill-router', { from: import.meta.url });
    if (!skillMod || typeof skillMod.recordSkillOutcome !== 'function') return null;
    return skillMod.recordSkillOutcome({
      skillIds,
      skillVersions,
      jobId,
      repoPath,
      role,
      allowedFiles,
      passed,
      verifyExitCode,
      tokensUsed,
      selectionMode,
      errorKind,
      dbPath,
    });
  } catch {
    return null;
  }
}

/**
 * Z-Probe Layer 2: Real Test Coverage & Git Churn Evidence Collector
 * Parses existing LCOV, Cobertura XML, and Istanbul/V8 JSON reports plus
 * recent git bugfix churn without running external builds or mutating workspace state.
 */

import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';
import { walkFiles } from './framework-detector.mjs';

function normPath(p) {
  return String(p || '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^[a-zA-Z]:/, '');
}

function finalizeStats(entry) {
  const linePct = entry.linesFound > 0
    ? Number(((entry.linesHit / entry.linesFound) * 100).toFixed(1))
    : null;
  const branchPct = entry.branchesFound > 0
    ? Number(((entry.branchesHit / entry.branchesFound) * 100).toFixed(1))
    : null;
  return {
    coverage_source: entry.source,
    line_coverage_pct: linePct,
    branch_coverage_pct: branchPct,
    uncovered_lines: entry.uncoveredLines.slice(0, 20)
  };
}

/**
 * Parses LCOV format into normalized per-file coverage stats.
 * @param {string} lcovText
 * @param {string} cwd
 * @returns {Map<string, object>}
 */
export function parseLcov(lcovText, cwd = '') {
  const out = new Map();
  const normCwd = normPath(cwd).replace(/\/+$/, '');
  let curFile = null;
  let linesHit = 0;
  let linesFound = 0;
  let branchesHit = 0;
  let branchesFound = 0;
  let uncoveredLines = [];

  const flush = () => {
    if (!curFile) return;
    let rel = normPath(curFile);
    if (normCwd && rel.toLowerCase().startsWith(normCwd.toLowerCase() + '/')) {
      rel = rel.slice(normCwd.length + 1);
    }
    out.set(rel, finalizeStats({
      source: 'lcov',
      linesHit,
      linesFound,
      branchesHit,
      branchesFound,
      uncoveredLines
    }));
  };

  for (const rawLine of String(lcovText || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith('SF:')) {
      flush();
      curFile = line.slice(3).trim();
      linesHit = 0;
      linesFound = 0;
      branchesHit = 0;
      branchesFound = 0;
      uncoveredLines = [];
    } else if (line.startsWith('DA:')) {
      const [lnStr, hitsStr] = line.slice(3).split(',');
      const ln = Number(lnStr);
      const hits = Number(hitsStr);
      if (Number.isFinite(ln) && Number.isFinite(hits)) {
        linesFound += 1;
        if (hits > 0) linesHit += 1;
        else uncoveredLines.push(ln);
      }
    } else if (line.startsWith('BRDA:')) {
      const parts = line.slice(5).split(',');
      const taken = parts[3];
      branchesFound += 1;
      if (taken !== '-' && Number(taken) > 0) branchesHit += 1;
    } else if (line === 'end_of_record') {
      flush();
      curFile = null;
    }
  }
  flush();
  return out;
}

/**
 * Parses Cobertura XML format into normalized per-file coverage stats.
 * @param {string} xmlText
 * @param {string} cwd
 * @returns {Map<string, object>}
 */
export function parseCoberturaXml(xmlText, cwd = '') {
  const out = new Map();
  const normCwd = normPath(cwd).replace(/\/+$/, '');
  const classRe = /<class\b[^>]*\bfilename=["']([^"']+)["'][^>]*>([\s\S]*?)<\/class>/gi;
  let m;

  while ((m = classRe.exec(String(xmlText || ''))) !== null) {
    let rel = normPath(m[1]);
    if (normCwd && rel.toLowerCase().startsWith(normCwd.toLowerCase() + '/')) {
      rel = rel.slice(normCwd.length + 1);
    }
    const body = m[2];
    let linesHit = 0;
    let linesFound = 0;
    let branchesHit = 0;
    let branchesFound = 0;
    const uncoveredLines = [];

    const lineRe = /<line\b([^>]+)\/?>/gi;
    let lm;
    while ((lm = lineRe.exec(body)) !== null) {
      const attrs = lm[1];
      const numM = attrs.match(/\bnumber=["'](\d+)["']/i);
      const hitsM = attrs.match(/\bhits=["'](\d+)["']/i);
      if (!numM || !hitsM) continue;
      const ln = Number(numM[1]);
      const hits = Number(hitsM[1]);
      linesFound += 1;
      if (hits > 0) linesHit += 1;
      else uncoveredLines.push(ln);

      const condM = attrs.match(/\bcondition-coverage=["'][^"']*?\((\d+)\/(\d+)\)/i);
      if (condM) {
        branchesHit += Number(condM[1]);
        branchesFound += Number(condM[2]);
      }
    }

    const prev = out.get(rel);
    if (prev) {
      // Merge multiple classes in same file
      const mergedUncov = [...new Set([...prev.uncovered_lines, ...uncoveredLines])].sort((a, b) => a - b);
      const totalL = (prev._lf || 0) + linesFound;
      const hitL = (prev._lh || 0) + linesHit;
      const totalB = (prev._bf || 0) + branchesFound;
      const hitB = (prev._bh || 0) + branchesHit;
      out.set(rel, {
        ...finalizeStats({ source: 'cobertura', linesHit: hitL, linesFound: totalL, branchesHit: hitB, branchesFound: totalB, uncoveredLines: mergedUncov }),
        _lf: totalL,
        _lh: hitL,
        _bf: totalB,
        _bh: hitB
      });
    } else {
      out.set(rel, {
        ...finalizeStats({ source: 'cobertura', linesHit, linesFound, branchesHit, branchesFound, uncoveredLines }),
        _lf: linesFound,
        _lh: linesHit,
        _bf: branchesFound,
        _bh: branchesHit
      });
    }
  }

  for (const [k, v] of out.entries()) {
    delete v._lf;
    delete v._lh;
    delete v._bf;
    delete v._bh;
    out.set(k, v);
  }
  return out;
}

/**
 * Parses Istanbul/V8 coverage-final.json or coverage-summary.json into normalized per-file coverage stats.
 * @param {string} jsonText
 * @param {string} cwd
 * @returns {Map<string, object>}
 */
export function parseIstanbulJson(jsonText, cwd = '') {
  const out = new Map();
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return out;
  }
  if (!parsed || typeof parsed !== 'object') return out;
  const normCwd = normPath(cwd).replace(/\/+$/, '');

  for (const [rawKey, val] of Object.entries(parsed)) {
    if (rawKey === 'total' || !val || typeof val !== 'object') continue;
    let rel = normPath(val.path || rawKey);
    if (normCwd && rel.toLowerCase().startsWith(normCwd.toLowerCase() + '/')) {
      rel = rel.slice(normCwd.length + 1);
    }

    if (val.lines && typeof val.lines.pct === 'number') {
      out.set(rel, {
        coverage_source: 'istanbul',
        line_coverage_pct: Number(val.lines.pct),
        branch_coverage_pct: typeof val.branches?.pct === 'number' ? Number(val.branches.pct) : null,
        uncovered_lines: []
      });
      continue;
    }

    const sMap = val.statementMap || {};
    const sCounts = val.s || {};
    let linesHit = 0;
    let linesFound = 0;
    const uncoveredLines = [];
    for (const [id, count] of Object.entries(sCounts)) {
      const startLine = sMap[id]?.start?.line;
      linesFound += 1;
      if (Number(count) > 0) linesHit += 1;
      else if (Number.isFinite(startLine)) uncoveredLines.push(startLine);
    }

    let branchesHit = 0;
    let branchesFound = 0;
    for (const arr of Object.values(val.b || {})) {
      if (!Array.isArray(arr)) continue;
      for (const cnt of arr) {
        branchesFound += 1;
        if (Number(cnt) > 0) branchesHit += 1;
      }
    }

    out.set(rel, finalizeStats({
      source: 'istanbul',
      linesHit,
      linesFound,
      branchesHit,
      branchesFound,
      uncoveredLines: [...new Set(uncoveredLines)].sort((a, b) => a - b)
    }));
  }
  return out;
}

function matchCoverageEntry(covMap, targetRel) {
  const cleanTarget = normPath(targetRel).toLowerCase();
  for (const [k, v] of covMap.entries()) {
    const lk = k.toLowerCase();
    if (lk === cleanTarget || lk.endsWith(`/${cleanTarget}`) || cleanTarget.endsWith(`/${lk}`)) {
      return v;
    }
  }
  return null;
}

/**
 * Discovers existing coverage artifacts (LCOV, Cobertura, Istanbul) in workspace and matches targetFiles.
 * @param {string} cwd
 * @param {string[]} targetFiles
 */
export function collectRealCoverage(cwd, targetFiles = []) {
  const result = {};
  if (!cwd || targetFiles.length === 0) return result;

  const parsedMaps = [];

  for (const rel of ['coverage/lcov.info', 'lcov.info']) {
    const p = path.join(cwd, rel);
    if (fs.existsSync(p)) {
      try {
        parsedMaps.push(parseLcov(fs.readFileSync(p, 'utf8'), cwd));
      } catch {}
    }
  }

  const cobFiles = [
    path.join(cwd, 'coverage.cobertura.xml'),
    path.join(cwd, 'coverage', 'cobertura-coverage.xml'),
    ...walkFiles(path.join(cwd, 'TestResults'), 10, [], {
      maxDepth: 3,
      filter: (_f, name) => /\.cobertura\.xml$/i.test(name)
    })
  ];
  for (const p of cobFiles) {
    if (fs.existsSync(p)) {
      try {
        parsedMaps.push(parseCoberturaXml(fs.readFileSync(p, 'utf8'), cwd));
      } catch {}
    }
  }

  for (const rel of ['coverage/coverage-final.json', 'coverage/coverage-summary.json']) {
    const p = path.join(cwd, rel);
    if (fs.existsSync(p)) {
      try {
        parsedMaps.push(parseIstanbulJson(fs.readFileSync(p, 'utf8'), cwd));
      } catch {}
    }
  }

  if (parsedMaps.length === 0) return result;

  for (const tf of targetFiles) {
    const cleanRel = tf.replace(/\\/g, '/').replace(/^\.\//, '');
    for (const map of parsedMaps) {
      const hit = matchCoverageEntry(map, cleanRel);
      if (hit) {
        result[cleanRel] = hit;
        break;
      }
    }
  }
  return result;
}

const BUGFIX_MSG_RE = /\b(fix|bug|race|deadlock|hotfix|revert|crash|leak|corrupt)\b/i;

function parseGitLogChurn(raw) {
  const out = {};
  let currentIsBugfix = false;
  for (const rawLine of String(raw || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('__COMMIT__\t')) {
      currentIsBugfix = BUGFIX_MSG_RE.test(line.slice(11));
      continue;
    }
    const norm = line.replace(/\\/g, '/');
    if (!out[norm]) out[norm] = { commits: 0, bugfix_commits: 0 };
    out[norm].commits += 1;
    if (currentIsBugfix) out[norm].bugfix_commits += 1;
  }
  return out;
}

/**
 * Collects recent git commit churn and bugfix counts for targetFiles (sync, timeout-bounded).
 * @param {string} cwd
 * @param {string[]} targetFiles
 */
export function collectGitChurn(cwd, targetFiles = []) {
  if (!cwd || targetFiles.length === 0 || !fs.existsSync(path.join(cwd, '.git'))) {
    return {};
  }
  const relTargets = targetFiles
    .map((f) => f.replace(/\\/g, '/').replace(/^\.\//, ''))
    .slice(0, 20);
  try {
    const raw = cp.execFileSync(
      'git',
      ['log', '-n', '60', '--format=__COMMIT__\t%s', '--name-only', '--', ...relTargets],
      { cwd, encoding: 'utf8', timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] }
    );
    return parseGitLogChurn(raw);
  } catch {
    return {};
  }
}

/**
 * Collects recent git commit churn asynchronously so it can run in parallel with static & graph analysis.
 * @param {string} cwd
 * @param {string[]} targetFiles
 * @returns {Promise<Record<string, { commits: number, bugfix_commits: number }>>}
 */
export function collectGitChurnAsync(cwd, targetFiles = []) {
  if (!cwd || targetFiles.length === 0 || !fs.existsSync(path.join(cwd, '.git'))) {
    return Promise.resolve({});
  }
  const relTargets = targetFiles
    .map((f) => f.replace(/\\/g, '/').replace(/^\.\//, ''))
    .slice(0, 20);
  return new Promise((resolve) => {
    cp.execFile(
      'git',
      ['log', '-n', '60', '--format=__COMMIT__\t%s', '--name-only', '--', ...relTargets],
      { cwd, encoding: 'utf8', timeout: 1500, windowsHide: true },
      (err, stdout) => {
        if (err || !stdout) return resolve({});
        resolve(parseGitLogChurn(stdout));
      }
    );
  });
}

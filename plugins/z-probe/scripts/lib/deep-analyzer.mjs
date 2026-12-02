/**
 * Z-Probe Layer 3: Opt-In Compiler, Linter & Native AST Analyzer (`deep: true`)
 * Consumes Roslyn SARIF, dotnet build, tsc, ruff, go vet, Python native `ast`,
 * and local TypeScript AST without adding any npm dependencies.
 */

import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { walkFiles, detectLanguageFromPath } from './framework-detector.mjs';

function mapRuleOrMsgToAxis(ruleId = '', message = '') {
  const text = `${ruleId} ${message}`;
  if (/\b(CA2100|CA3001|CA3002|CA3003|CA3006|CA3012|CA5350|CA5351|CA5364|S2077|S3649|B602|B608|eval|exec|sql|injection|xss|shell)\b/i.test(text)) {
    return { axis: 'AUTH_SECURITY_INJECTION', severity: 0.92 };
  }
  if (/\b(CS4014|CA2007|CA2012|CA2016|deadlock|race|concurrent|mutex|lock|async)\b/i.test(text)) {
    return { axis: 'CONCURRENCY_LOCK', severity: 0.86 };
  }
  if (/\b(CA2000|CA1031|CA2213|IDisposable|Dispose|S2486|S108|B110|TS2322|finally|catch|empty)\b/i.test(text)) {
    return { axis: 'STATE_LIFECYCLE_RESOURCE', severity: 0.82 };
  }
  if (/\b(CS8600|CS8602|CS8604|TS2531|TS2532|TS18048|null|undefined|overflow|precision|divide)\b/i.test(text)) {
    return { axis: 'DATA_BOUNDARY_PRECISION', severity: 0.76 };
  }
  if (/\b(transaction|commit|rollback|sqlcommand|savechanges)\b/i.test(text)) {
    return { axis: 'DB_TRANSACTION_CONSISTENCY', severity: 0.85 };
  }
  return { axis: 'STATE_LIFECYCLE_RESOURCE', severity: 0.74 };
}

function normalizeDiagnosticFile(rawUri, cwd, targetSet) {
  let clean = String(rawUri || '')
    .replace(/^file:\/\/\/?/i, '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '');

  const normCwd = String(cwd || '').replace(/\\/g, '/').replace(/\/+$/, '');
  if (normCwd && clean.toLowerCase().startsWith(normCwd.toLowerCase() + '/')) {
    clean = clean.slice(normCwd.length + 1);
  }

  if (!targetSet || targetSet.size === 0) return clean;
  const lower = clean.toLowerCase();
  for (const tf of targetSet) {
    const ltf = tf.toLowerCase();
    if (lower === ltf || lower.endsWith(`/${ltf}`) || ltf.endsWith(`/${lower}`)) {
      return tf;
    }
  }
  const base = path.posix.basename(lower);
  const baseMatches = [...targetSet].filter((t) => path.posix.basename(t.toLowerCase()) === base);
  return baseMatches.length === 1 ? baseMatches[0] : null;
}

/**
 * Parses SARIF v2.1 JSON (Roslyn, ESLint SARIF, etc.) into grounded FACT findings.
 */
export function parseSarifDiagnostics(sarifJson, cwd = '', targetSet = new Set()) {
  let doc;
  try {
    doc = typeof sarifJson === 'string' ? JSON.parse(sarifJson) : sarifJson;
  } catch {
    return [];
  }
  const findings = [];
  for (const run of doc?.runs || []) {
    for (const res of run?.results || []) {
      const loc = res?.locations?.[0]?.physicalLocation;
      const uri = loc?.artifactLocation?.uri;
      const line = loc?.region?.startLine || 1;
      const file = normalizeDiagnosticFile(uri, cwd, targetSet);
      if (!file) continue;
      const ruleId = String(res.ruleId || 'SARIF');
      const msg = String(res.message?.text || ruleId).trim();
      const mapped = mapRuleOrMsgToAxis(ruleId, msg);
      findings.push({
        epistemic_class: 'FACT',
        axis_category: mapped.axis,
        pattern_id: `COMPILER_${ruleId}`,
        source: 'roslyn-sarif',
        severity_hint: mapped.severity,
        source_ref: `${file}:${line}`,
        detail: `[${ruleId}] ${msg.slice(0, 140)}`
      });
    }
  }
  return findings;
}

/**
 * Parses `dotnet build` / MSBuild diagnostic lines (`File.cs(line,col): warning CA2100: ...`).
 */
export function parseDotnetBuildOutput(stdout, cwd = '', targetSet = new Set()) {
  const findings = [];
  const lineRe = /^\s*(.+?)\((\d+),\d+\):\s*(error|warning)\s+([A-Z]{2}\d+)\s*:\s*(.+?)(?:\s+\[.*\])?\s*$/gm;
  let m;
  while ((m = lineRe.exec(String(stdout || ''))) !== null) {
    const file = normalizeDiagnosticFile(m[1].trim(), cwd, targetSet);
    if (!file) continue;
    const ruleId = m[4];
    const msg = m[5].trim();
    const mapped = mapRuleOrMsgToAxis(ruleId, msg);
    findings.push({
      epistemic_class: 'FACT',
      axis_category: mapped.axis,
      pattern_id: `DOTNET_${ruleId}`,
      source: 'dotnet-build',
      severity_hint: m[3] === 'error' ? Math.max(mapped.severity, 0.85) : mapped.severity,
      source_ref: `${file}:${Number(m[2])}`,
      detail: `[${ruleId}] ${msg.slice(0, 140)}`
    });
  }
  return findings;
}

/**
 * Parses `tsc --noEmit --pretty false` diagnostics (`file.ts(line,col): error TS2532: ...`).
 */
export function parseTscOutput(stdout, cwd = '', targetSet = new Set()) {
  const findings = [];
  const lineRe = /^\s*(.+?)\((\d+),\d+\):\s*(error|warning)\s+(TS\d+)\s*:\s*(.+)$/gm;
  let m;
  while ((m = lineRe.exec(String(stdout || ''))) !== null) {
    const file = normalizeDiagnosticFile(m[1].trim(), cwd, targetSet);
    if (!file) continue;
    const ruleId = m[4];
    const msg = m[5].trim();
    const mapped = mapRuleOrMsgToAxis(ruleId, msg);
    findings.push({
      epistemic_class: 'FACT',
      axis_category: mapped.axis,
      pattern_id: `TSC_${ruleId}`,
      source: 'tsc',
      severity_hint: mapped.severity,
      source_ref: `${file}:${Number(m[2])}`,
      detail: `[${ruleId}] ${msg.slice(0, 140)}`
    });
  }
  return findings;
}

/**
 * Parses `ruff check --output-format json` diagnostics.
 */
export function parseRuffOutput(jsonText, cwd = '', targetSet = new Set()) {
  let items;
  try {
    items = typeof jsonText === 'string' ? JSON.parse(jsonText) : jsonText;
  } catch {
    return [];
  }
  if (!Array.isArray(items)) return [];
  const findings = [];
  for (const item of items) {
    const file = normalizeDiagnosticFile(item.filename, cwd, targetSet);
    if (!file) continue;
    const line = item.location?.row || 1;
    const ruleId = String(item.code || 'RUFF');
    const msg = String(item.message || ruleId);
    const mapped = mapRuleOrMsgToAxis(ruleId, msg);
    findings.push({
      epistemic_class: 'FACT',
      axis_category: mapped.axis,
      pattern_id: `RUFF_${ruleId}`,
      source: 'ruff',
      severity_hint: mapped.severity,
      source_ref: `${file}:${line}`,
      detail: `[${ruleId}] ${msg.slice(0, 140)}`
    });
  }
  return findings;
}

/**
 * Parses `go vet` stderr lines (`file.go:line:col: message`).
 */
export function parseGoVetOutput(stderr, cwd = '', targetSet = new Set()) {
  const findings = [];
  const lineRe = /^\s*(.+?\.go):(\d+)(?::\d+)?:\s*(.+)$/gm;
  let m;
  while ((m = lineRe.exec(String(stderr || ''))) !== null) {
    const file = normalizeDiagnosticFile(m[1].trim(), cwd, targetSet);
    if (!file) continue;
    const msg = m[3].trim();
    const mapped = mapRuleOrMsgToAxis('GOVET', msg);
    findings.push({
      epistemic_class: 'FACT',
      axis_category: mapped.axis,
      pattern_id: 'GO_VET_DIAGNOSTIC',
      source: 'go-vet',
      severity_hint: mapped.severity,
      source_ref: `${file}:${Number(m[2])}`,
      detail: `[go vet] ${msg.slice(0, 140)}`
    });
  }
  return findings;
}

const PY_AST_SCRIPT = `
import ast, json, sys
out = []
for rel, absp in json.loads(sys.argv[1]):
    try:
        src = open(absp, encoding='utf-8').read()
        tree = ast.parse(src, filename=rel)
    except Exception:
        continue
    for node in ast.walk(tree):
        if isinstance(node, ast.ExceptHandler):
            if len(node.body) == 1 and isinstance(node.body[0], ast.Pass):
                out.append({"file": rel, "line": node.lineno, "pattern_id": "EMPTY_CATCH_SWALLOW", "axis": "STATE_LIFECYCLE_RESOURCE", "sev": 0.85, "detail": "Python AST: except handler contains only pass"})
        elif isinstance(node, ast.Call):
            fn = node.func
            name = fn.id if isinstance(fn, ast.Name) else (fn.attr if isinstance(fn, ast.Attribute) else "")
            if name in ("eval", "exec"):
                out.append({"file": rel, "line": node.lineno, "pattern_id": "AST_UNSAFE_EVAL", "axis": "AUTH_SECURITY_INJECTION", "sev": 0.92, "detail": f"Python AST: dynamic {name}() call"})
            elif isinstance(fn, ast.Attribute) and isinstance(fn.value, ast.Name) and fn.value.id == "subprocess":
                for kw in node.keywords:
                    if kw.arg == "shell" and isinstance(kw.value, ast.Constant) and kw.value.value is True:
                        out.append({"file": rel, "line": node.lineno, "pattern_id": "AST_SUBPROCESS_SHELL", "axis": "AUTH_SECURITY_INJECTION", "sev": 0.90, "detail": "Python AST: subprocess(..., shell=True)"})
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            for d in node.args.defaults:
                if isinstance(d, (ast.List, ast.Dict, ast.Set)):
                    out.append({"file": rel, "line": node.lineno, "pattern_id": "AST_MUTABLE_DEFAULT", "axis": "STATE_LIFECYCLE_RESOURCE", "sev": 0.78, "detail": f"Python AST: mutable default argument in {node.name}()"})
print(json.dumps(out))
`;

/**
 * Runs zero-dependency Python `ast.parse` inspection via installed python3/python.
 */
export function runPythonNativeAst(cwd, pyFiles = []) {
  if (!pyFiles || pyFiles.length === 0) return { used: false, findings: [] };
  const pairs = pyFiles
    .map((f) => {
      const rel = f.replace(/\\/g, '/');
      const abs = path.isAbsolute(rel) ? rel : path.resolve(cwd, rel);
      return fs.existsSync(abs) ? [rel, abs] : null;
    })
    .filter(Boolean);
  if (pairs.length === 0) return { used: false, findings: [] };

  for (const pyBin of ['python3', 'python']) {
    try {
      const raw = cp.execFileSync(pyBin, ['-c', PY_AST_SCRIPT, JSON.stringify(pairs)], {
        cwd,
        encoding: 'utf8',
        timeout: 3000,
        stdio: ['ignore', 'pipe', 'ignore']
      });
      const items = JSON.parse(raw || '[]');
      return {
        used: true,
        findings: items.map((it) => ({
          epistemic_class: 'FACT',
          axis_category: it.axis,
          pattern_id: it.pattern_id,
          source: 'python-ast',
          severity_hint: it.sev,
          source_ref: `${it.file}:${it.line}`,
          detail: it.detail
        }))
      };
    } catch {}
  }
  return { used: false, findings: [] };
}

/**
 * Runs real TypeScript AST inspection if `<cwd>/node_modules/typescript` is installed locally.
 */
export async function runLocalTsAst(cwd, jsTsFiles = []) {
  const tsEntry = path.join(cwd, 'node_modules', 'typescript', 'lib', 'typescript.js');
  if (!fs.existsSync(tsEntry) || jsTsFiles.length === 0) {
    return { used: false, findings: [] };
  }
  let ts;
  try {
    const mod = await import(pathToFileURL(tsEntry).href);
    ts = mod.default || mod;
  } catch {
    return { used: false, findings: [] };
  }

  const findings = [];
  for (const tf of jsTsFiles) {
    const rel = tf.replace(/\\/g, '/');
    const abs = path.isAbsolute(rel) ? rel : path.resolve(cwd, rel);
    if (!fs.existsSync(abs)) continue;
    let src = '';
    try {
      src = fs.readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    const sf = ts.createSourceFile(rel, src, ts.ScriptTarget.Latest, true);
    const visit = (node) => {
      if (ts.isCatchClause(node) && node.block && node.block.statements.length === 0) {
        const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        findings.push({
          epistemic_class: 'FACT',
          axis_category: 'STATE_LIFECYCLE_RESOURCE',
          pattern_id: 'EMPTY_CATCH_SWALLOW',
          source: 'ts-ast',
          severity_hint: 0.85,
          source_ref: `${rel}:${pos.line + 1}`,
          detail: 'TypeScript AST: empty catch block silently swallows exceptions.'
        });
      } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'eval') {
        const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        findings.push({
          epistemic_class: 'FACT',
          axis_category: 'AUTH_SECURITY_INJECTION',
          pattern_id: 'AST_UNSAFE_EVAL',
          source: 'ts-ast',
          severity_hint: 0.92,
          source_ref: `${rel}:${pos.line + 1}`,
          detail: 'TypeScript AST: dynamic eval() invocation.'
        });
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return { used: true, findings };
}

/**
 * Runs opt-in compiler, SARIF, and native AST checks across targetFiles.
 */
export async function runDeepAnalysis({ cwd = process.cwd(), targetFiles = [] }) {
  const toolsUsed = [];
  const findings = [];
  const targetSet = new Set(targetFiles.map((f) => f.replace(/\\/g, '/').replace(/^\.\//, '')));

  // 1. Existing SARIF files (root or TestResults)
  const sarifFiles = walkFiles(cwd, 15, [], {
    maxDepth: 3,
    filter: (_f, name) => /\.sarif$/i.test(name)
  });
  for (const sf of sarifFiles) {
    try {
      const parsed = parseSarifDiagnostics(fs.readFileSync(sf, 'utf8'), cwd, targetSet);
      if (!toolsUsed.includes('roslyn-sarif')) toolsUsed.push('roslyn-sarif');
      findings.push(...parsed);
    } catch {}
  }

  const pyFiles = targetFiles.filter((f) => detectLanguageFromPath(f) === 'python');
  const jsFiles = targetFiles.filter((f) => detectLanguageFromPath(f) === 'js');
  const csFiles = targetFiles.filter((f) => detectLanguageFromPath(f) === 'csharp');
  const goFiles = targetFiles.filter((f) => detectLanguageFromPath(f) === 'go');

  // 2. Python native AST + optional ruff
  if (pyFiles.length > 0) {
    const pyAst = runPythonNativeAst(cwd, pyFiles);
    if (pyAst.used) {
      toolsUsed.push('python-ast');
      findings.push(...pyAst.findings);
    }
    try {
      const res = cp.spawnSync('ruff', ['check', '--output-format', 'json', ...pyFiles], {
        cwd,
        encoding: 'utf8',
        timeout: 8000,
        stdio: ['ignore', 'pipe', 'ignore']
      });
      if (res.status !== null && !res.error && res.stdout) {
        toolsUsed.push('ruff');
        findings.push(...parseRuffOutput(res.stdout, cwd, targetSet));
      }
    } catch {}
  }

  // 3. Local TypeScript AST + optional tsc
  if (jsFiles.length > 0) {
    const tsAst = await runLocalTsAst(cwd, jsFiles);
    if (tsAst.used) {
      toolsUsed.push('ts-ast');
      findings.push(...tsAst.findings);
    }
    const localTsc = path.join(cwd, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');
    if (fs.existsSync(path.join(cwd, 'tsconfig.json')) && fs.existsSync(localTsc)) {
      try {
        const res = cp.spawnSync(localTsc, ['--noEmit', '--pretty', 'false'], {
          cwd,
          encoding: 'utf8',
          timeout: 12000,
          stdio: ['ignore', 'pipe', 'pipe']
        });
        if (res.status !== null && !res.error) {
          toolsUsed.push('tsc');
          findings.push(...parseTscOutput(`${res.stdout || ''}\n${res.stderr || ''}`, cwd, targetSet));
        }
      } catch {}
    }
  }

  // 4. Optional dotnet build (when .csproj/.sln exists)
  if (csFiles.length > 0) {
    const hasProj = walkFiles(cwd, 5, [], { maxDepth: 2, filter: (_f, n) => /\.(csproj|sln)$/i.test(n) }).length > 0;
    if (hasProj) {
      try {
        const res = cp.spawnSync('dotnet', ['build', '--no-restore', '-v:q', '-nologo'], {
          cwd,
          encoding: 'utf8',
          timeout: 12000,
          stdio: ['ignore', 'pipe', 'pipe']
        });
        if (res.status !== null && !res.error) {
          toolsUsed.push('dotnet-build');
          findings.push(...parseDotnetBuildOutput(`${res.stdout || ''}\n${res.stderr || ''}`, cwd, targetSet));
        }
      } catch {}
    }
  }

  // 5. Optional go vet
  if (goFiles.length > 0 && fs.existsSync(path.join(cwd, 'go.mod'))) {
    try {
      const res = cp.spawnSync('go', ['vet', './...'], {
        cwd,
        encoding: 'utf8',
        timeout: 12000,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      if (res.status !== null && !res.error) {
        toolsUsed.push('go-vet');
        findings.push(...parseGoVetOutput(res.stderr || '', cwd, targetSet));
      }
    } catch {}
  }

  return {
    tools_used: [...new Set(toolsUsed)],
    findings
  };
}

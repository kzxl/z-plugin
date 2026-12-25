/**
 * Z-Probe Target-First Polyglot Framework Detector
 * Resolves test frameworks using target file languages, ancestor manifest walks,
 * and noise-filtered workspace manifest discovery without 400-file truncation.
 */

import fs from 'node:fs';
import path from 'node:path';
import { isLinkedWorktree } from './linked-worktree.mjs';

export const SUPPORTED_FRAMEWORKS = Object.freeze([
  'xunit',
  'nunit',
  'mstest',
  'dotnet-custom',
  'vitest',
  'jest',
  'node-test',
  'node-assert',
  'mocha',
  'playwright',
  'pytest',
  'unittest',
  'go-test',
  'cargo-test',
  'junit',
  'z-vision'
]);

export const IGNORE_DIRS = new Set([
  'node_modules',
  '.git',
  'bin',
  'obj',
  'dist',
  'build',
  '.z-probe',
  '.vs',
  '.z-plugin',
  '.qoder',
  '.agent',
  '.idea',
  '.vscode',
  '.next',
  '.nuxt',
  'coverage',
  'TestResults',
  'packages',
  '.venv',
  'venv',
  '__pycache__',
  'target',
  '.gradle',
  'out',
  'wwwroot'
]);

const MANIFEST_BASENAME_RE = /^(package\.json|Directory\.Packages\.props|pytest\.ini|pyproject\.toml|conftest\.py|setup\.cfg|go\.mod|Cargo\.toml|pom\.xml|build\.gradle(?:\.kts)?|(?:vitest|jest|playwright|cypress)\.config\.[a-z0-9]+)$/i;
const PROJECT_EXT_RE = /\.(csproj|fsproj)$/i;

/**
 * Recursively walks directory skipping IGNORE_DIRS and nested linked git worktrees, supporting optional predicate filter and maxDepth.
 * @param {string} dir
 * @param {number} maxFiles
 * @param {string[]} out
 * @param {{ filter?: (fullPath: string, name: string) => boolean, maxDepth?: number, _depth?: number }} options
 * @returns {string[]}
 */
export function walkFiles(dir, maxFiles = 2000, out = [], options = {}) {
  const maxDepth = options.maxDepth ?? 10;
  const depth = options._depth ?? 0;
  if (depth > maxDepth || !fs.existsSync(dir) || out.length >= maxFiles) return out;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  if (depth > 0 && isLinkedWorktree(dir, entries)) return out;
  for (const ent of entries) {
    if (out.length >= maxFiles) break;
    if (ent.isDirectory()) {
      if (!IGNORE_DIRS.has(ent.name)) {
        walkFiles(path.join(dir, ent.name), maxFiles, out, {
          ...options,
          _depth: depth + 1
        });
      }
    } else if (ent.isFile()) {
      const fullPath = path.join(dir, ent.name);
      if (!options.filter || options.filter(fullPath, ent.name)) {
        out.push(fullPath);
      }
    }
  }
  return out;
}

/**
 * Maps a file path extension to a normalized language family.
 * @param {string} filePath
 * @returns {'csharp'|'js'|'python'|'go'|'rust'|'java'|'unknown'}
 */
export function detectLanguageFromPath(filePath) {
  const lower = String(filePath || '').toLowerCase();
  if (/\.(cs|fs|xaml|razor)$/.test(lower)) return 'csharp';
  if (/\.(js|mjs|cjs|ts|tsx|jsx|vue|svelte)$/.test(lower)) return 'js';
  if (/\.py$/.test(lower)) return 'python';
  if (/\.go$/.test(lower)) return 'go';
  if (/\.rs$/.test(lower)) return 'rust';
  if (/\.(java|kt|kts)$/.test(lower)) return 'java';
  return 'unknown';
}

function isManifestFile(name) {
  return MANIFEST_BASENAME_RE.test(name) || PROJECT_EXT_RE.test(name);
}

/**
 * Collects manifest and test-config files across the workspace without a source-file cap.
 * @param {string} cwd
 * @param {number} maxDepth
 * @returns {string[]}
 */
export function findManifestFiles(cwd, maxDepth = 6) {
  return walkFiles(cwd, 500, [], {
    maxDepth,
    filter: (_fullPath, name) => isManifestFile(name)
  });
}

function safeReadText(filePath, maxBytes = 65536) {
  try {
    return fs.readFileSync(filePath, 'utf8').slice(0, maxBytes);
  } catch {
    return '';
  }
}

function detectDotnetFrameworkFromXml(xmlText) {
  if (!xmlText) return null;
  if (/MSTest|Microsoft\.VisualStudio\.TestTools/i.test(xmlText)) return 'mstest';
  if (/\bNUnit\b/i.test(xmlText)) return 'nunit';
  if (/\bxunit\b/i.test(xmlText)) return 'xunit';
  return null;
}

function detectJsFrameworkFromPkg(pkgPath) {
  const raw = safeReadText(pkgPath);
  if (!raw) return null;
  try {
    const pkg = JSON.parse(raw);
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    const testScript = String(pkg.scripts?.test || '');
    let primary = null;
    if (deps.vitest || /\bvitest\b/i.test(testScript)) primary = 'vitest';
    else if (deps.jest || /\bjest\b/i.test(testScript)) primary = 'jest';
    else if (deps.mocha || /\bmocha\b/i.test(testScript)) primary = 'mocha';
    else if (/\bnode\s+--test\b/i.test(testScript)) primary = 'node-test';
    else if (deps['@playwright/test'] || /\bplaywright\b/i.test(testScript)) primary = 'playwright';

    const secondary = [];
    if ((deps['@playwright/test'] || /\bplaywright\b/i.test(testScript)) && primary !== 'playwright') {
      secondary.push('playwright');
    }
    return primary ? { framework: primary, secondary } : (secondary.length ? { framework: null, secondary } : null);
  } catch {
    return null;
  }
}

function detectPythonFrameworkFromDir(dir) {
  if (fs.existsSync(path.join(dir, 'pytest.ini')) || fs.existsSync(path.join(dir, 'conftest.py'))) {
    return 'pytest';
  }
  const pyproject = safeReadText(path.join(dir, 'pyproject.toml'));
  if (pyproject && /\bpytest\b/i.test(pyproject)) return 'pytest';
  const setupCfg = safeReadText(path.join(dir, 'setup.cfg'));
  if (setupCfg && /\bpytest\b/i.test(setupCfg)) return 'pytest';
  try {
    const reqFiles = fs.readdirSync(dir).filter((f) => /^requirements.*\.txt$/i.test(f));
    for (const rf of reqFiles) {
      if (/\bpytest\b/i.test(safeReadText(path.join(dir, rf)))) return 'pytest';
    }
  } catch {}
  return null;
}

function getAncestorDirs(startDir, stopDir) {
  const dirs = [];
  let curr = path.resolve(startDir);
  const root = path.resolve(stopDir);
  while (true) {
    dirs.push(curr);
    if (curr === root) break;
    const parent = path.dirname(curr);
    if (parent === curr) break;
    curr = parent;
  }
  return dirs;
}

/**
 * Returns true if target files represent WinForms/WPF desktop UI requiring z-vision secondary checks.
 * @param {string} cwd
 * @param {string[]} targetFiles
 * @returns {boolean}
 */
export function detectDesktopUi(cwd, targetFiles = []) {
  const desktopUiMarkerRe = /\b(System\.Windows\.Forms|System\.Windows\.Controls|InitializeComponent\s*\(|DevExpress\.Xtra|:\s*(Form|UserControl|XtraForm|XtraUserControl|Window)\b)/;
  for (const tf of targetFiles) {
    if (/\.(xaml|xaml\.cs|Designer\.cs)$/i.test(tf)) return true;
    if (/\.cs$/i.test(tf)) {
      const absPath = path.isAbsolute(tf) ? tf : path.resolve(cwd, tf);
      if (fs.existsSync(absPath)) {
        const txt = safeReadText(absPath, 32768);
        if (desktopUiMarkerRe.test(txt)) return true;
      }
    }
  }
  return false;
}

function detectDominantLanguage(targetFiles) {
  const counts = {};
  for (const tf of targetFiles) {
    const lang = detectLanguageFromPath(tf);
    if (lang === 'unknown') continue;
    counts[lang] = (counts[lang] || 0) + 1;
  }
  let best = 'unknown';
  let bestCount = 0;
  for (const [lang, cnt] of Object.entries(counts)) {
    if (cnt > bestCount) {
      best = lang;
      bestCount = cnt;
    }
  }
  return best;
}

function inspectDirForLanguage(dir, lang) {
  const secondary = [];
  let entries = [];
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return { framework: null, secondary };
  }

  if (lang === 'js') {
    if (entries.some((f) => /^playwright\.config\./i.test(f))) secondary.push('playwright');
    if (entries.some((f) => /^vitest\.config\./i.test(f))) return { framework: 'vitest', secondary };
    if (entries.some((f) => /^jest\.config\./i.test(f))) return { framework: 'jest', secondary };
    if (entries.includes('package.json')) {
      const res = detectJsFrameworkFromPkg(path.join(dir, 'package.json'));
      if (res) {
        return { framework: res.framework, secondary: [...secondary, ...res.secondary] };
      }
    }
  } else if (lang === 'csharp') {
    const projFiles = entries
      .filter((f) => PROJECT_EXT_RE.test(f) || f === 'Directory.Packages.props')
      .sort((a, b) => (/test|spec/i.test(b) ? 1 : 0) - (/test|spec/i.test(a) ? 1 : 0));
    for (const pf of projFiles) {
      const fw = detectDotnetFrameworkFromXml(safeReadText(path.join(dir, pf)));
      if (fw) return { framework: fw, secondary };
    }
  } else if (lang === 'python') {
    const fw = detectPythonFrameworkFromDir(dir);
    if (fw) return { framework: fw, secondary };
  }
  return { framework: null, secondary };
}

function detectCustomDotnetTestRunner(cwd, projFiles) {
  for (const item of projFiles) {
    const base = path.basename(item.f);
    if (/test|spec/i.test(base) && (/<OutputType>\s*Exe\s*<\/OutputType>/i.test(item.txt) || /<IsTestProject>\s*true/i.test(item.txt))) {
      return true;
    }
  }
  const csTests = walkFiles(cwd, 30, [], {
    maxDepth: 6,
    filter: (fullPath, name) => /\.cs$/i.test(name) && /(^|[\\/])tests?[\\/]|(Test|Tests|Spec)\.cs$/i.test(fullPath)
  });
  for (const f of csTests) {
    const txt = safeReadText(f, 32768);
    if (txt && !/\[(?:Fact|Theory|Test|TestMethod)\b/.test(txt)) {
      return true;
    }
  }
  return false;
}

function detectFromWorkspaceManifests(cwd, manifests, langFilter = null) {
  const secondary = [];
  const byName = (re) => manifests.filter((f) => re.test(path.basename(f)));

  if (!langFilter || langFilter === 'csharp') {
    const projFiles = manifests
      .filter((f) => PROJECT_EXT_RE.test(f) || path.basename(f) === 'Directory.Packages.props')
      .map((f) => {
        const txt = safeReadText(f);
        const isTest = /test|spec/i.test(path.basename(f)) || /<IsTestProject>\s*true/i.test(txt) || path.basename(f) === 'Directory.Packages.props';
        return { f, txt, isTest };
      })
      .sort((a, b) => Number(b.isTest) - Number(a.isTest));
    for (const item of projFiles) {
      const fw = detectDotnetFrameworkFromXml(item.txt);
      if (fw) return { framework: fw, secondary };
    }
    if ((langFilter === 'csharp' || projFiles.length > 0) && detectCustomDotnetTestRunner(cwd, projFiles)) {
      return { framework: 'dotnet-custom', secondary };
    }
    if (langFilter === 'csharp') return { framework: 'xunit', secondary };
  }

  if (!langFilter || langFilter === 'js') {
    if (byName(/^playwright\.config\./i).length > 0) secondary.push('playwright');
    if (byName(/^vitest\.config\./i).length > 0) return { framework: 'vitest', secondary };
    if (byName(/^jest\.config\./i).length > 0) return { framework: 'jest', secondary };
    const rootPkg = path.join(cwd, 'package.json');
    const pkgs = fs.existsSync(rootPkg) ? [rootPkg, ...byName(/^package\.json$/i).filter((p) => p !== rootPkg)] : byName(/^package\.json$/i);
    for (const p of pkgs) {
      const res = detectJsFrameworkFromPkg(p);
      if (res) {
        secondary.push(...res.secondary);
        if (res.framework) return { framework: res.framework, secondary };
      }
    }
    if (langFilter === 'js') return { framework: 'node-assert', secondary };
  }

  if (!langFilter || langFilter === 'python') {
    if (byName(/^(pytest\.ini|conftest\.py)$/i).length > 0) return { framework: 'pytest', secondary };
    for (const pyProj of byName(/^pyproject\.toml$/i)) {
      if (/\bpytest\b/i.test(safeReadText(pyProj))) return { framework: 'pytest', secondary };
    }
    for (const setupCfg of byName(/^setup\.cfg$/i)) {
      if (/\bpytest\b/i.test(safeReadText(setupCfg))) return { framework: 'pytest', secondary };
    }
    if (langFilter === 'python') return { framework: 'pytest', secondary };
  }

  if (!langFilter || langFilter === 'go') {
    if (byName(/^go\.mod$/i).length > 0 || langFilter === 'go') return { framework: 'go-test', secondary };
  }

  if (!langFilter || langFilter === 'rust') {
    if (byName(/^Cargo\.toml$/i).length > 0 || langFilter === 'rust') return { framework: 'cargo-test', secondary };
  }

  if (!langFilter || langFilter === 'java') {
    if (byName(/^(pom\.xml|build\.gradle(?:\.kts)?)$/i).length > 0 || langFilter === 'java') return { framework: 'junit', secondary };
  }

  return { framework: null, secondary };
}

/**
 * Detects the repository's primary test framework and optional secondary UI verification tools.
 * @param {string} cwd
 * @param {string[]} targetFiles
 * @returns {{ framework: string, language: string, secondary_frameworks: string[] }}
 */
export function detectTestFramework(cwd = process.cwd(), targetFiles = []) {
  const absCwd = path.resolve(cwd);
  const dominantLang = detectDominantLanguage(targetFiles);
  let framework = null;
  const secondarySet = new Set();

  // 1. Target-first ancestor walk
  for (const tf of targetFiles) {
    const lang = detectLanguageFromPath(tf);
    if (lang === 'unknown') continue;
    const absTarget = path.isAbsolute(tf) ? tf : path.resolve(absCwd, tf);
    const startDir = fs.existsSync(absTarget) && fs.statSync(absTarget).isDirectory()
      ? absTarget
      : path.dirname(absTarget);
    const stopDir = startDir.toLowerCase().startsWith(absCwd.toLowerCase()) ? absCwd : path.parse(startDir).root;
    for (const dir of getAncestorDirs(startDir, stopDir)) {
      const hit = inspectDirForLanguage(dir, lang);
      for (const s of hit.secondary) secondarySet.add(s);
      if (hit.framework && !framework) {
        framework = hit.framework;
        break;
      }
    }
    if (framework) break;
  }

  // 2. Workspace manifest fallback (scoped to dominant language if known)
  if (!framework) {
    const manifests = findManifestFiles(absCwd);
    const langScope = dominantLang !== 'unknown' ? dominantLang : null;
    const fallback = detectFromWorkspaceManifests(absCwd, manifests, langScope);
    for (const s of fallback.secondary) secondarySet.add(s);
    framework = fallback.framework || 'node-assert';
  }

  // 3. Desktop UI secondary verification (z-vision)
  if (detectDesktopUi(absCwd, targetFiles)) {
    secondarySet.add('z-vision');
  }

  secondarySet.delete(framework);
  return {
    framework,
    language: dominantLang,
    secondary_frameworks: Array.from(secondarySet)
  };
}

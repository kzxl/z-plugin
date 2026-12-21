import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { validateGatesList } from './runtime-bridge.mjs';

const SECRET_RE = /(^|\/)(\.env(\..+)?|.*\.(pem|key|p12|pfx|jks)|.*secret.*|id_rsa|id_ed25519)$/;
const SAFE_ENV_TEMPLATE_RE = /(^|\/)\.env\.(example|sample|template)$/;
const VALID_MERGE_STRATEGIES = new Set(['merge', 'squash', 'keep_branch']);
const MAX_WORKFLOW_MD_CHARS = 16_384;

export function canonicalRepoPath(repoRoot) {
  const resolved = path.resolve(String(repoRoot || ''));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function computeCommandHash(command) {
  return crypto.createHash('sha256').update(String(command), 'utf8').digest('hex');
}

function normalizeRelText(relPath) {
  return String(relPath || '').trim().replaceAll('\\', '/').replace(/^(\.\/)+/, '');
}

export function isSecretPath(relPath) {
  const norm = normalizeRelText(relPath).toLowerCase();
  if (!norm) return false;
  if (SAFE_ENV_TEMPLATE_RE.test(norm)) return false;
  return SECRET_RE.test(norm);
}

export function validateRelativeRepoPath(relPath, repoRoot) {
  if (typeof relPath !== 'string' || !relPath.trim()) {
    throw new Error('Hydration path must be a non-empty relative path.');
  }
  const raw = relPath.trim();
  if (path.isAbsolute(raw) || /^[a-zA-Z]:/.test(raw) || raw.startsWith('/') || raw.startsWith('\\')) {
    throw new Error(`Hydration path must be relative to the repository root: '${raw}'.`);
  }
  const norm = normalizeRelText(raw).replace(/\/+$/, '');
  if (!norm || norm === '.') {
    throw new Error(`Invalid hydration path: '${raw}'.`);
  }
  const segments = norm.split('/');
  if (segments.some((seg) => seg === '..' || seg === '')) {
    throw new Error(`Hydration path cannot contain traversal segments: '${raw}'.`);
  }
  if (segments[0].toLowerCase() === '.git') {
    throw new Error(`Hydration path cannot target .git internals: '${raw}'.`);
  }

  const rootAbs = path.resolve(repoRoot);
  const srcAbs = path.resolve(rootAbs, norm);
  const relFromRoot = path.relative(rootAbs, srcAbs);
  if (!relFromRoot || relFromRoot.startsWith('..') || path.isAbsolute(relFromRoot)) {
    throw new Error(`Hydration path escapes repository root: '${raw}'.`);
  }

  if (fs.existsSync(srcAbs)) {
    const realRoot = fs.realpathSync(rootAbs);
    const realSrc = fs.realpathSync(srcAbs);
    const realRel = path.relative(realRoot, realSrc);
    if (realRel.startsWith('..') || path.isAbsolute(realRel)) {
      throw new Error(`Hydration symlink target escapes repository root: '${raw}'.`);
    }
  }

  return { norm, srcAbs };
}

function validateStringArray(value, fieldName) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || !item.trim())) {
    throw new Error(`Invalid .zcrew.json field '${fieldName}': expected an array of non-empty strings.`);
  }
  return value.map((item) => item.trim());
}

export function loadRepoConfig(repoRoot) {
  const rootAbs = path.resolve(repoRoot);
  const configPath = path.join(rootAbs, '.zcrew.json');
  const workflowPath = path.join(rootAbs, '.zcrew', 'WORKFLOW.md');

  let config = null;
  if (fs.existsSync(configPath)) {
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    } catch (err) {
      throw new Error(`Invalid JSON in .zcrew.json: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Invalid .zcrew.json: expected a JSON object.');
    }
    if (parsed.verifyCommand !== undefined && typeof parsed.verifyCommand !== 'string') {
      throw new Error("Invalid .zcrew.json field 'verifyCommand': expected a string.");
    }
    if (parsed.mergeStrategy !== undefined && !VALID_MERGE_STRATEGIES.has(parsed.mergeStrategy)) {
      throw new Error("Invalid .zcrew.json field 'mergeStrategy': expected merge, squash, or keep_branch.");
    }
    if (parsed.setupCommand !== undefined && typeof parsed.setupCommand !== 'string') {
      throw new Error("Invalid .zcrew.json field 'setupCommand': expected a string.");
    }
    if (parsed.cleanupCommand !== undefined && typeof parsed.cleanupCommand !== 'string') {
      throw new Error("Invalid .zcrew.json field 'cleanupCommand': expected a string.");
    }
    if (parsed.promptAppend !== undefined && typeof parsed.promptAppend !== 'string') {
      throw new Error("Invalid .zcrew.json field 'promptAppend': expected a string.");
    }
    if (parsed.enrichBrief !== undefined && typeof parsed.enrichBrief !== 'boolean') {
      throw new Error("Invalid .zcrew.json field 'enrichBrief': expected a boolean.");
    }
    const gates = parsed.gates !== undefined ? validateGatesList(parsed.gates, ".zcrew.json field 'gates'") : [];

    config = {
      verifyCommand: parsed.verifyCommand?.trim() || null,
      mergeStrategy: parsed.mergeStrategy ?? null,
      symlinkPaths: validateStringArray(parsed.symlinkPaths, 'symlinkPaths'),
      copyPaths: validateStringArray(parsed.copyPaths, 'copyPaths'),
      setupCommand: parsed.setupCommand?.trim() || null,
      cleanupCommand: parsed.cleanupCommand?.trim() || null,
      promptAppend: parsed.promptAppend?.trim() || null,
      gates,
      enrichBrief: Boolean(parsed.enrichBrief),
    };
  }

  let workflowMarkdown = null;
  if (fs.existsSync(workflowPath)) {
    const raw = fs.readFileSync(workflowPath, 'utf8').trim();
    if (raw) workflowMarkdown = raw.slice(0, MAX_WORKFLOW_MD_CHARS);
  }

  return {
    config,
    workflowMarkdown,
    configPath: config ? configPath : null,
    workflowPath: workflowMarkdown ? workflowPath : null,
  };
}

function trustStorePath(dataDir) {
  return path.join(path.resolve(dataDir), 'trusted-repos.json');
}

export function loadTrustStore(dataDir) {
  if (!dataDir) return { version: 1, repos: {} };
  const filePath = trustStorePath(dataDir);
  if (!fs.existsSync(filePath)) return { version: 1, repos: {} };
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || typeof parsed.repos !== 'object' || !parsed.repos) {
      return { version: 1, repos: {} };
    }
    return { version: 1, repos: parsed.repos };
  } catch {
    return { version: 1, repos: {} };
  }
}

function saveTrustStore(dataDir, store) {
  const filePath = trustStorePath(dataDir);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(store, null, 2)}\n`, 'utf8');
}

export function trustRepoCommands(dataDir, repoRoot, payload = {}) {
  const key = canonicalRepoPath(repoRoot);
  const store = loadTrustStore(dataDir);
  const existing = store.repos[key] ?? {};
  const next = {
    repoPath: path.resolve(repoRoot),
    setupHash: existing.setupHash ?? null,
    cleanupHash: existing.cleanupHash ?? null,
    allowedSecretCopyPaths: Array.isArray(existing.allowedSecretCopyPaths) ? existing.allowedSecretCopyPaths : [],
    trustedAt: new Date().toISOString(),
  };

  if (typeof payload.setupCommand === 'string' && payload.setupCommand.trim()) {
    next.setupHash = computeCommandHash(payload.setupCommand.trim());
  }
  if (typeof payload.cleanupCommand === 'string' && payload.cleanupCommand.trim()) {
    next.cleanupHash = computeCommandHash(payload.cleanupCommand.trim());
  }
  if (Array.isArray(payload.allowedSecretCopyPaths)) {
    const merged = new Set(next.allowedSecretCopyPaths);
    for (const rel of payload.allowedSecretCopyPaths) {
      if (typeof rel !== 'string' || !rel.trim()) continue;
      const { norm } = validateRelativeRepoPath(rel, repoRoot);
      merged.add(process.platform === 'win32' ? norm.toLowerCase() : norm);
    }
    next.allowedSecretCopyPaths = Array.from(merged).sort();
  }

  store.repos[key] = next;
  saveTrustStore(dataDir, store);
  return next;
}

export function revokeRepoTrust(dataDir, repoRoot) {
  const key = canonicalRepoPath(repoRoot);
  const store = loadTrustStore(dataDir);
  const existed = Boolean(store.repos[key]);
  delete store.repos[key];
  saveTrustStore(dataDir, store);
  return { repoPath: path.resolve(repoRoot), revoked: existed };
}

export function isCommandTrusted(dataDir, repoRoot, kind, command) {
  if (!dataDir || !command || typeof command !== 'string') return false;
  const key = canonicalRepoPath(repoRoot);
  const entry = loadTrustStore(dataDir).repos[key];
  if (!entry) return false;
  const expectedHash = kind === 'setupCommand' ? entry.setupHash : kind === 'cleanupCommand' ? entry.cleanupHash : null;
  if (!expectedHash) return false;
  return expectedHash === computeCommandHash(command.trim());
}

export function isSecretCopyTrusted(dataDir, repoRoot, normRelPath) {
  if (!dataDir || !normRelPath) return false;
  const key = canonicalRepoPath(repoRoot);
  const entry = loadTrustStore(dataDir).repos[key];
  if (!entry || !Array.isArray(entry.allowedSecretCopyPaths)) return false;
  const needle = process.platform === 'win32' ? normRelPath.toLowerCase() : normRelPath;
  return entry.allowedSecretCopyPaths.some(
    (allowed) => (process.platform === 'win32' ? String(allowed).toLowerCase() : String(allowed)) === needle,
  );
}

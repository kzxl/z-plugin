import path from 'node:path';

const PLUGIN_DOMAIN_MAP = Object.freeze({
  'z-mind': 'architecture',
  'z-gate': 'quality',
  'z-craft': 'ui',
  'z-probe': 'testing',
  'z-brain': 'memory',
  'z-token': 'performance',
  'z-vision': 'desktop-ui',
  'z-crew': 'orchestration',
  'z-skill': 'orchestration',
});

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'when',
  'use', 'using', 'used', 'can', 'will', 'must', 'all', 'any', 'not', 'only',
  'before', 'after', 'over', 'more', 'less', 'also', 'such', 'have', 'has',
  'are', 'was', 'were', 'been', 'how', 'why', 'what', 'who', 'each', 'both',
]);

export function estimateTokens(text) {
  return Math.ceil(String(text || '').length / 4);
}

function unquote(val) {
  const s = String(val ?? '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

function parseInlineArray(raw) {
  const s = String(raw || '').trim();
  if (!s.startsWith('[') || !s.endsWith(']')) {
    return s ? s.split(',').map((item) => unquote(item)).filter(Boolean) : [];
  }
  const inner = s.slice(1, -1).trim();
  if (!inner) return [];
  const items = [];
  let current = '';
  let quote = null;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if ((ch === '"' || ch === "'") && inner[i - 1] !== '\\') {
      if (quote === ch) quote = null;
      else if (!quote) quote = ch;
      current += ch;
      continue;
    }
    if (ch === ',' && !quote) {
      const cleaned = unquote(current);
      if (cleaned) items.push(cleaned);
      current = '';
      continue;
    }
    current += ch;
  }
  const tail = unquote(current);
  if (tail) items.push(tail);
  return items;
}

function parseFrontmatter(rawText) {
  const text = String(rawText || '').replace(/^\uFEFF/, '');
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    return { meta: {}, body: text.trim() };
  }
  const lines = match[1].split(/\r?\n/);
  const meta = {};
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const kv = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1].trim();
    const rest = kv[2].trim();
    if (rest === '|' || rest === '>') {
      const block = [];
      let baseIndent = null;
      while (i + 1 < lines.length) {
        const next = lines[i + 1];
        if (!next.trim()) {
          block.push('');
          i++;
          continue;
        }
        const indentMatch = next.match(/^(\s+)/);
        if (!indentMatch) break;
        const indent = indentMatch[1].length;
        if (baseIndent === null) baseIndent = indent;
        if (indent < baseIndent) break;
        block.push(next.slice(baseIndent));
        i++;
      }
      meta[key] = block.join(rest === '|' ? '\n' : ' ').trim();
      continue;
    }
    if (rest.startsWith('[')) {
      meta[key] = parseInlineArray(rest);
      continue;
    }
    meta[key] = unquote(rest);
  }
  return { meta, body: match[2].trim() };
}

function extractKeywords(text, limit = 16) {
  const tokens = String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9_+#.-]+/)
    .map((t) => t.replace(/^[._-]+|[._-]+$/g, ''))
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t));
  return [...new Set(tokens)].slice(0, limit);
}

function inferDomainFromPath(filePath) {
  const norm = String(filePath || '').replaceAll('\\', '/');
  const libMatch = norm.match(/\/library\/([^/]+)\/[^/]+\/SKILL\.md$/i);
  if (libMatch) return libMatch[1].toLowerCase();
  const pluginMatch = norm.match(/\/plugins\/([^/]+)\/skills\/[^/]+\/SKILL\.md$/i);
  if (pluginMatch) return PLUGIN_DOMAIN_MAP[pluginMatch[1].toLowerCase()] || pluginMatch[1].toLowerCase();
  return 'general';
}

function inferIdFromPath(filePath) {
  const dir = path.basename(path.dirname(String(filePath || '')));
  return dir.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'skill';
}

function synthesizeCard(description, body) {
  const parts = [];
  if (description) parts.push(description.trim());
  const bullets = [];
  for (const line of String(body || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (/^[-*]\s+/.test(trimmed)) {
      const cleaned = trimmed.replace(/^[-*]\s+/, '').trim();
      if (cleaned.length >= 12 && cleaned.length <= 160) {
        bullets.push(`- ${cleaned}`);
        if (bullets.length >= 4) break;
      }
    }
  }
  if (bullets.length > 0) parts.push(bullets.join('\n'));
  const combined = parts.join('\n').trim();
  const maxChars = 540; // ~135 tokens
  if (combined.length <= maxChars) return combined;
  return `${combined.slice(0, maxChars - 3).trimEnd()}...`;
}

function toStringArray(value) {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  if (typeof value === 'string' && value.trim()) {
    return value.split(',').map((v) => v.trim()).filter(Boolean);
  }
  return [];
}

export function parseSkillMarkdown(rawText, filePath, options = {}) {
  const { meta, body } = parseFrontmatter(rawText);
  const source = options.source || 'library';
  const id = String(meta.id || meta.name || inferIdFromPath(filePath))
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-');
  const name = String(meta.name || id).trim();
  const description = String(meta.description || '').trim();
  const domain = String(meta.domain || inferDomainFromPath(filePath)).trim().toLowerCase();
  const roles = toStringArray(meta.roles).map((r) => r.toLowerCase());
  const extensions = toStringArray(meta.extensions).map((e) => e.toLowerCase());
  const rawKeywords = toStringArray(meta.keywords).map((k) => k.toLowerCase());
  const keywords = rawKeywords.length > 0
    ? [...new Set(rawKeywords)]
    : extractKeywords(`${name} ${description}`);
  const conflictsWith = toStringArray(meta.conflicts_with ?? meta.conflictsWith).map((c) => c.toLowerCase());
  const parsedPriority = Number.parseInt(String(meta.priority ?? ''), 10);
  const priority = Number.isFinite(parsedPriority) ? parsedPriority : 50;
  const card = String(meta.card || '').trim() || synthesizeCard(description, body);

  return {
    id,
    name,
    description: description || card.split(/\r?\n/)[0] || name,
    domain,
    roles,
    extensions,
    keywords,
    conflictsWith,
    priority,
    card,
    body,
    path: path.resolve(String(filePath || '')),
    source,
    cardTokens: estimateTokens(card),
    bodyTokens: estimateTokens(body),
  };
}

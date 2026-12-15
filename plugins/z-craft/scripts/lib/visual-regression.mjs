/**
 * Visual-regression checks paired with zcraft_preview HTML.
 * Static HTML cues + a bounded CSSOM-lite pass over <style> rules (no browser daemon).
 */

const FINDING = (id, severity, message, suggestion) => ({ id, severity, message, suggestion });

function extractStyleBlocks(html) {
  const blocks = [];
  const re = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  let m;
  while ((m = re.exec(html))) blocks.push(m[1]);
  return blocks.join('\n');
}

/**
 * Minimal rule bag: selector -> declaration map for a handful of layout-critical properties.
 */
export function parseStyleRules(cssText) {
  const rules = [];
  const cleaned = String(cssText || '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@[^{]+\{[\s\S]*?\}/g, '');
  const re = /([^{}@]+)\{([^}]*)\}/g;
  let m;
  while ((m = re.exec(cleaned))) {
    const selectors = m[1].split(',').map((s) => s.trim()).filter(Boolean);
    const decls = {};
    for (const part of m[2].split(';')) {
      const idx = part.indexOf(':');
      if (idx < 0) continue;
      const prop = part.slice(0, idx).trim().toLowerCase();
      const val = part.slice(idx + 1).trim().toLowerCase();
      if (prop) decls[prop] = val;
    }
    for (const sel of selectors) rules.push({ selector: sel, decls });
  }
  return rules;
}

function computedFor(rules, candidates) {
  const out = {};
  for (const rule of rules) {
    const hit = candidates.some((c) => rule.selector === c || rule.selector.endsWith(` ${c}`) || rule.selector.startsWith(`${c}.`) || rule.selector.startsWith(`${c}:`));
    if (!hit) continue;
    Object.assign(out, rule.decls);
  }
  return out;
}

/**
 * Bounded CSSOM-lite audit using parsed <style> rules (no headless browser).
 */
export function auditComputedStyleHints(html, options = {}) {
  const source = String(html || '');
  const findings = [];
  const rules = parseStyleRules(extractStyleBlocks(source));
  const rootStyle = computedFor(rules, ['html', 'body', ':root']);

  if (/overflow\s*:\s*hidden/.test(rootStyle.overflow || '')) {
    findings.push(
      FINDING(
        'VR-CSSOM-OVERFLOW-ROOT',
        'P1',
        'Computed-style hint: html/body overflow is hidden.',
        'Allow document scroll; confine overflow:hidden to discrete media or modal shells.'
      )
    );
  }

  const fixedRules = rules.filter((r) => /fixed|sticky/.test(r.decls.position || ''));
  const maxFixed = options.maxFixedOverlays ?? 3;
  if (fixedRules.length > maxFixed) {
    findings.push(
      FINDING(
        'VR-CSSOM-FIXED',
        'P2',
        `Computed-style hint: ${fixedRules.length} fixed/sticky rules exceed ${maxFixed}.`,
        'Keep at most one sticky chrome layer on the first viewport.'
      )
    );
  }

  const heroRules = rules.filter((r) => /hero|banner|promo/i.test(r.selector));
  if (heroRules.length > 2) {
    findings.push(
      FINDING(
        'VR-CSSOM-HERO',
        'P2',
        `Computed-style hint: ${heroRules.length} hero/banner/promo selectors compete.`,
        'Keep one dominant visual plane in the first viewport.'
      )
    );
  }

  return findings;
}

/**
 * @param {string} html
 * @param {{ maxFixedOverlays?: number, maxH1?: number, cssom?: boolean }} [options]
 * @returns {{ score: number, findings: object[], summary: string }}
 */
export function auditPreviewHtml(html, options = {}) {
  const source = String(html || '');
  const findings = [];
  const maxFixed = options.maxFixedOverlays ?? 3;
  const maxH1 = options.maxH1 ?? 1;

  const fixedOverlays = (source.match(/position\s*:\s*fixed/gi) || []).length
    + (source.match(/\bfixed\b(?=[\s"'`])/g) || []).length;
  if (fixedOverlays > maxFixed) {
    findings.push(
      FINDING(
        'VR-DENSITY-FIXED',
        'P2',
        `High fixed/overlay density (${fixedOverlays} > ${maxFixed}).`,
        'Keep at most one sticky chrome layer; avoid stacking promotional overlays on the first viewport.'
      )
    );
  }

  const absoluteCount = (source.match(/position\s*:\s*absolute/gi) || []).length;
  if (absoluteCount > 8) {
    findings.push(
      FINDING(
        'VR-DENSITY-ABSOLUTE',
        'P3',
        `Many absolute-positioned nodes (${absoluteCount}).`,
        'Prefer flow layout for content; reserve absolute positioning for controlled overlays.'
      )
    );
  }

  const h1Count = (source.match(/<h1\b/gi) || []).length;
  if (h1Count > maxH1) {
    findings.push(
      FINDING(
        'VR-FOCAL-H1',
        'P1',
        `Multiple H1 headings (${h1Count}); focal point is diluted.`,
        'Use a single H1 for the primary message on the first viewport.'
      )
    );
  }

  const competingHero =
    /class=["'][^"']*(?:hero|banner|promo)[^"']*["']/gi.test(source) &&
    (source.match(/class=["'][^"']*(?:hero|banner|promo)[^"']*["']/gi) || []).length > 2;
  if (competingHero) {
    findings.push(
      FINDING(
        'VR-FOCAL-HERO',
        'P2',
        'Multiple hero/banner/promo regions compete for attention.',
        'Keep one dominant visual plane in the first viewport; move secondary promos below.'
      )
    );
  }

  if (/overflow\s*:\s*hidden/i.test(source) && /<(?:body|html)\b/i.test(source)) {
    const bodyOverflowHidden =
      /(?:body|html)\s*\{[^}]*overflow\s*:\s*hidden/i.test(source) ||
      /<(?:body|html)\b[^>]*style=["'][^"']*overflow\s*:\s*hidden/i.test(source);
    if (bodyOverflowHidden) {
      findings.push(
        FINDING(
          'VR-OVERFLOW-ROOT',
          'P1',
          'Root html/body uses overflow:hidden, which can clip content and break scroll.',
          'Allow document scroll; confine overflow:hidden to discrete media or modal shells.'
        )
      );
    }
  }

  if (/\b-?\d{3,}px\b/.test(source) && /(?:left|top|right|bottom|translate)\s*:/i.test(source)) {
    findings.push(
      FINDING(
        'VR-OVERFLOW-OFFSET',
        'P3',
        'Large absolute offsets detected; content may overflow small viewports.',
        'Prefer responsive units and container queries over large hard-coded pixel offsets.'
      )
    );
  }

  if (options.cssom !== false) {
    for (const f of auditComputedStyleHints(source, options)) {
      if (!findings.some((x) => x.id === f.id || (x.id === 'VR-OVERFLOW-ROOT' && f.id === 'VR-CSSOM-OVERFLOW-ROOT'))) {
        findings.push(f);
      }
    }
  }

  const penalty = findings.reduce((n, f) => n + (f.severity === 'P1' ? 25 : f.severity === 'P2' ? 15 : 8), 0);
  const score = Math.max(0, 100 - penalty);
  const summary =
    findings.length === 0
      ? 'Visual regression audit clean (density / focal / overflow / cssom-lite).'
      : `${findings.length} visual finding(s); score ${score}/100.`;

  return { score, findings, summary };
}

/**
 * Convenience: audit a preview artifact from generateCanvasWidget / zcraft_preview.
 */
export function auditCanvasPreview(preview, options = {}) {
  const html = typeof preview === 'string' ? preview : preview?.html || preview?.previewBlock || '';
  return auditPreviewHtml(html, options);
}

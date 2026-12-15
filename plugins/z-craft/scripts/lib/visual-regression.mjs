/**
 * Static visual-regression checks paired with zcraft_preview HTML.
 * Audits layout density, focal-point restraint, and overflow risk without a browser daemon.
 */

const FINDING = (id, severity, message, suggestion) => ({ id, severity, message, suggestion });

/**
 * @param {string} html
 * @param {{ maxFixedOverlays?: number, maxH1?: number }} [options]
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

  const penalty = findings.reduce((n, f) => n + (f.severity === 'P1' ? 25 : f.severity === 'P2' ? 15 : 8), 0);
  const score = Math.max(0, 100 - penalty);
  const summary =
    findings.length === 0
      ? 'Visual regression audit clean (density / focal / overflow).'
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

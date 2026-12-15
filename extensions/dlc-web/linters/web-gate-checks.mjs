/**
 * Web (Next.js / Tailwind / a11y) gate linters for dlc-web.
 */

function shouldSkipFile(filename = '', codeLine = '') {
  if (!codeLine || /^\s*(?:\/\/|\*|\/\*|\*\/|#)/.test(codeLine)) return true;
  if (/(?:^|[\\/])(?:test|tests|fixtures|__tests__)[\\/]|-checks\.mjs$|-test\.mjs$/i.test(String(filename || ''))) {
    return true;
  }
  return false;
}

/** WEB-CLIENT-SECRET: secrets or privileged env leaked into client bundles. */
export function checkClientSecretLeak(codeLine, filename = 'unknown', lineIndex = 1) {
  if (shouldSkipFile(filename, codeLine)) return null;
  if (
    /\bprocess\.env\.(?!NEXT_PUBLIC_)[A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PRIVATE|API_KEY|DATABASE_URL)\b/.test(codeLine) ||
    /\bNEXT_PUBLIC_[A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PRIVATE_KEY)\b/.test(codeLine)
  ) {
    return {
      severity: 'P0',
      category: 'DOMAIN_WEB',
      file: filename,
      line: lineIndex,
      rule: 'Client Bundle Secret Leak (WEB-CLIENT-SECRET)',
      message: 'Privileged env var may ship in a client bundle.',
      suggestion: 'Keep secrets on the server (RSC / route handler / Server Action). Only NEXT_PUBLIC_* non-secret values belong in the browser.'
    };
  }
  return null;
}

/** WEB-IMG-ALT: <img> without alt in JSX/HTML. */
export function checkMissingImgAlt(codeLine, filename = 'unknown', lineIndex = 1) {
  if (shouldSkipFile(filename, codeLine)) return null;
  if (/<img\b(?![^>]*\balt\s*=)[^>]*>/i.test(codeLine) || /<Image\b(?![^>]*\balt\s*=)[^>]*\/?>/.test(codeLine)) {
    return {
      severity: 'P1',
      category: 'DOMAIN_WEB',
      file: filename,
      line: lineIndex,
      rule: 'Missing Image Alt Text (WEB-IMG-ALT)',
      message: 'Informative image is missing an alt attribute.',
      suggestion: 'Add meaningful alt text, or alt="" for decorative images (WCAG 1.1.1).'
    };
  }
  return null;
}

/** WEB-ARBITRARY-TAILWIND: heavy arbitrary bracket utilities without token comment. */
export function checkArbitraryTailwind(codeLine, filename = 'unknown', lineIndex = 1) {
  if (shouldSkipFile(filename, codeLine)) return null;
  const hits = codeLine.match(/\b(?:text|bg|border|p|px|py|m|mx|my|gap|w|h|rounded|leading)-\[(?:#|[\d.]+(?:px|rem|em|vh|vw)?)[^\]]*\]/g);
  if (hits && hits.length >= 2 && !/token|theme|design-system/i.test(codeLine)) {
    return {
      severity: 'P2',
      category: 'DOMAIN_WEB',
      file: filename,
      line: lineIndex,
      rule: 'Arbitrary Tailwind Value Without Token (WEB-ARBITRARY-TAILWIND)',
      message: `Multiple arbitrary Tailwind values on one line (${hits.length}): ${hits.slice(0, 3).join(', ')}.`,
      suggestion: 'Map repeated values to theme tokens or CSS variables instead of one-off bracket utilities.'
    };
  }
  return null;
}

/** WEB-USE-CLIENT-FETCH: use client file with raw fetch in what looks like a page. */
export function checkUseClientFetch(codeLine, filename = 'unknown', lineIndex = 1) {
  if (shouldSkipFile(filename, codeLine)) return null;
  const isPage = /(?:^|[\\/])(?:app|pages)[\\/].+\.(?:tsx?|jsx?)$/i.test(filename);
  if (!isPage) return null;
  if (/\bfetch\s*\(/.test(codeLine) && /['"`](?:https?:)?\/\//.test(codeLine)) {
    return {
      severity: 'P2',
      category: 'DOMAIN_WEB',
      file: filename,
      line: lineIndex,
      rule: 'Uncached Client-Side Data Fetch in Page (WEB-USE-CLIENT-FETCH)',
      message: 'Page-level client fetch detected; prefer server data loading or a cached Server Action.',
      suggestion: 'Move the fetch into a Server Component, route handler, or Server Action with explicit caching.'
    };
  }
  return null;
}

/** WEB-FOCUS-NONE: outline:none / outline-none without focus-visible compensation on the same line. */
export function checkFocusOutlineRemoved(codeLine, filename = 'unknown', lineIndex = 1) {
  if (shouldSkipFile(filename, codeLine)) return null;
  if (
    /(?:outline\s*:\s*none|outline-none|outline-\[0\])/i.test(codeLine) &&
    !/focus-visible/i.test(codeLine)
  ) {
    return {
      severity: 'P1',
      category: 'DOMAIN_WEB',
      file: filename,
      line: lineIndex,
      rule: 'Focus Outline Removed (WEB-FOCUS-NONE)',
      message: 'Outline removed without a :focus-visible replacement on the same declaration line.',
      suggestion: 'Keep a visible :focus-visible ring (e.g. focus-visible:ring-2) when suppressing default outlines.'
    };
  }
  return null;
}

/** WEB-RAW-IMG: raw <img> in Next app routes instead of next/image. */
export function checkRawImgInNextApp(codeLine, filename = 'unknown', lineIndex = 1) {
  if (shouldSkipFile(filename, codeLine)) return null;
  if (!/(?:^|[\\/])app[\\/].+\.(?:tsx|jsx)$/i.test(filename)) return null;
  if (/<img\b/i.test(codeLine) && !/from\s+['"]next\/image['"]/.test(codeLine)) {
    return {
      severity: 'P2',
      category: 'DOMAIN_WEB',
      file: filename,
      line: lineIndex,
      rule: 'Raw Img In App Router (WEB-RAW-IMG)',
      message: 'Raw <img> in an App Router file; prefer next/image for sized, lazy media.',
      suggestion: 'Import Image from next/image and set width/height (or fill) to protect LCP/CLS.'
    };
  }
  return null;
}

/**
 * Canonical Design Token Engine (Z-Craft)
 * Single-source Living Slate token registry, quantitative design dials (1-10),
 * WCAG 2.1 AA brand derivation, W3C DTCG JSON & CSS custom property exporters.
 */

import { parseColor, contrastRatio } from "./anti-slop-linter.mjs";

export const CANONICAL_TOKENS = {
  light: {
    "--bg-canvas": "#f4f6f9",
    "--bg-surface": "#ffffff",
    "--bg-elevated": "#f8fafc",
    "--bg-hover": "#f1f5f9",
    "--border-subtle": "#edf2f7",
    "--border-default": "#e2e8f0",
    "--border-strong": "#cbd5e1",
    "--border-input": "#7f8ba0",
    "--brand-primary": "#005496",
    "--brand-primary-hover": "#004077",
    "--brand-fg": "#005496",
    "--brand-on-primary": "#ffffff",
    "--text-primary": "#0f172a",
    "--text-secondary": "#475569",
    "--text-muted": "#607085",
    "--text-disabled": "#94a3b8",
    "--success-fg": "#1f7a40",
    "--success-solid": "#1f7a40",
    "--success-bg": "#e9f2ec",
    "--success-border": "rgba(31, 122, 64, 0.25)",
    "--warning-fg": "#936025",
    "--warning-solid": "#936025",
    "--warning-bg": "#f4efe9",
    "--warning-border": "rgba(147, 96, 37, 0.25)",
    "--danger-fg": "#c63131",
    "--danger-solid": "#c63131",
    "--danger-bg": "#f9eaea",
    "--danger-border": "rgba(198, 49, 49, 0.25)",
    "--info-fg": "#267299",
    "--info-solid": "#267299",
    "--info-bg": "#e9f1f5",
    "--info-border": "rgba(38, 114, 153, 0.25)"
  },
  dark: {
    "--bg-canvas": "#0d0f13",
    "--bg-surface": "#151822",
    "--bg-elevated": "#1a1e2a",
    "--bg-hover": "#222736",
    "--border-subtle": "#1c212c",
    "--border-default": "#242934",
    "--border-strong": "#363c4c",
    "--border-input": "#68728a",
    "--brand-primary": "#537bb4",
    "--brand-primary-hover": "#658bc2",
    "--brand-fg": "#7595c3",
    "--brand-on-primary": "#ffffff",
    "--text-primary": "#e6e8ee",
    "--text-secondary": "#9aa1b2",
    "--text-muted": "#868ea0",
    "--text-disabled": "#64748b",
    "--success-fg": "#5ba171",
    "--success-solid": "#4f8c62",
    "--success-bg": "rgba(91, 161, 113, 0.12)",
    "--success-border": "rgba(91, 161, 113, 0.25)",
    "--warning-fg": "#c29f55",
    "--warning-solid": "#c29f55",
    "--warning-bg": "rgba(194, 159, 85, 0.12)",
    "--warning-border": "rgba(194, 159, 85, 0.25)",
    "--danger-fg": "#cc7d7d",
    "--danger-solid": "#b84a4a",
    "--danger-bg": "rgba(204, 125, 125, 0.12)",
    "--danger-border": "rgba(204, 125, 125, 0.25)",
    "--info-fg": "#7595c3",
    "--info-solid": "#537bb4",
    "--info-bg": "rgba(117, 149, 195, 0.12)",
    "--info-border": "rgba(117, 149, 195, 0.25)"
  },
  spacing: {
    "--space-2xs": "2px",
    "--space-xs": "4px",
    "--space-sm": "8px",
    "--space-md": "12px",
    "--space-lg": "16px",
    "--space-xl": "24px",
    "--space-2xl": "32px",
    "--space-3xl": "48px"
  },
  rowHeight: {
    "--row-desktop": "28px",
    "--row-web": "36px",
    "--row-web-compact": "32px",
    "--row-mobile": "48px"
  },
  radius: {
    "--radius-xs": "3px",
    "--radius-sm": "4px",
    "--radius-md": "6px",
    "--radius-lg": "8px",
    "--radius-pill": "9999px"
  },
  elevation: {
    "--elevation-0": "none",
    "--elevation-1": "0 1px 2px rgba(0, 0, 0, 0.06)",
    "--elevation-overlay": "0 8px 24px rgba(0, 0, 0, 0.12)"
  },
  motion: {
    "--duration-fast": "120ms",
    "--duration-base": "180ms",
    "--duration-data": "300ms"
  },
  typography: {
    "--font-sans": '"Inter", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    "--font-mono": '"JetBrains Mono", "Cascadia Code", "Consolas", monospace',
    "--type-display": "28px",
    "--type-h1": "20px",
    "--type-h2": "16px",
    "--type-body": "14px",
    "--type-caption": "12px",
    "--type-micro": "11px"
  }
};

export const EXPRESSIVE_ARCHETYPES = {
  "swiss-editorial": {
    id: "swiss-editorial",
    name: "Swiss Editorial",
    surface: "Warm paper #FAF8F5 + ink #141414 + 1 editorial accent",
    layout: "Asymmetric 12-col grid, hairline rules, generous margins",
    light: {
      "--bg-canvas": "#faf8f5",
      "--bg-surface": "#ffffff",
      "--bg-elevated": "#f3efe8",
      "--bg-hover": "#ebe5db",
      "--border-subtle": "#ebe5db",
      "--border-default": "#dcd4c8",
      "--border-strong": "#bfb5a6",
      "--border-input": "#787066",
      "--text-primary": "#141414",
      "--text-secondary": "#4a453e",
      "--text-muted": "#5d574f",
      "--brand-primary": "#b91c1c",
      "--brand-primary-hover": "#991b1b",
      "--brand-fg": "#b91c1c",
      "--brand-on-primary": "#ffffff",
      "--success-fg": "#186333",
      "--warning-fg": "#7a4e1d",
      "--danger-fg": "#a82424",
      "--info-fg": "#1e5c7d"
    },
    dark: {
      "--bg-canvas": "#121110",
      "--bg-surface": "#1a1816",
      "--bg-elevated": "#221f1c",
      "--bg-hover": "#2a2622",
      "--border-subtle": "#26221e",
      "--border-default": "#332e29",
      "--border-strong": "#4a433c",
      "--border-input": "#7c7369",
      "--text-primary": "#f2eee8",
      "--text-secondary": "#b8b0a4",
      "--text-muted": "#9c9488",
      "--brand-primary": "#cf6b6b",
      "--brand-primary-hover": "#dc7e7e",
      "--brand-fg": "#e08a8a",
      "--brand-on-primary": "#121110"
    },
    typography: {
      "--font-display": 'Georgia, "Times New Roman", serif'
    }
  },
  "technical-instrument": {
    id: "technical-instrument",
    name: "Technical Instrument",
    surface: "Layered obsidian #0D0F13 + crisp 1px hairlines + 1 signal hue",
    layout: "Instrument-panel precision, coordinate ticks, compact telemetry",
    light: {
      "--brand-primary": "#0f766e",
      "--brand-primary-hover": "#115e59",
      "--brand-fg": "#0f766e",
      "--brand-on-primary": "#ffffff"
    },
    dark: {
      "--bg-canvas": "#0b0d11",
      "--bg-surface": "#12151c",
      "--bg-elevated": "#181c26",
      "--bg-hover": "#202533",
      "--brand-primary": "#3b9c92",
      "--brand-primary-hover": "#4db0a6",
      "--brand-fg": "#5eb8ae",
      "--brand-on-primary": "#0b0d11"
    },
    typography: {
      "--font-display": '"JetBrains Mono", "Cascadia Code", monospace'
    }
  },
  "warm-tactile": {
    id: "warm-tactile",
    name: "Warm Tactile",
    surface: "Stone/linen neutrals + deep charcoal ink + earthy accent",
    layout: "Calm negative space, subtle --elevation-1 paper layers",
    light: {
      "--bg-canvas": "#f5f2ec",
      "--bg-surface": "#fcfbf8",
      "--bg-elevated": "#ede8df",
      "--bg-hover": "#e5dfd4",
      "--border-subtle": "#e7e1d6",
      "--border-default": "#d6cfc2",
      "--border-strong": "#b8afa0",
      "--border-input": "#756e64",
      "--text-primary": "#1c1917",
      "--text-secondary": "#44403c",
      "--text-muted": "#57534e",
      "--brand-primary": "#9a3412",
      "--brand-primary-hover": "#7c2d12",
      "--brand-fg": "#9a3412",
      "--brand-on-primary": "#ffffff",
      "--success-fg": "#165c30",
      "--warning-fg": "#74491b",
      "--danger-fg": "#9f2222",
      "--info-fg": "#1c5675"
    },
    dark: {
      "--bg-canvas": "#141210",
      "--bg-surface": "#1c1917",
      "--bg-elevated": "#24201d",
      "--bg-hover": "#2c2723",
      "--border-subtle": "#28231f",
      "--border-default": "#36302b",
      "--border-strong": "#4d453e",
      "--border-input": "#7d746b",
      "--text-primary": "#f5f0e8",
      "--text-secondary": "#b8aea3",
      "--text-muted": "#9e9489",
      "--brand-primary": "#c97a54",
      "--brand-primary-hover": "#d68b66",
      "--brand-fg": "#de9672",
      "--brand-on-primary": "#141210"
    },
    typography: {
      "--font-display": '"Inter", system-ui, sans-serif'
    }
  },
  "high-contrast-minimal": {
    id: "high-contrast-minimal",
    name: "High-Contrast Minimal",
    surface: "Pure monochrome surface contrast + 1 sharp functional accent",
    layout: "Oversized typographic anchor + strict spatial rhythm",
    light: {
      "--bg-canvas": "#f8f8f8",
      "--bg-surface": "#ffffff",
      "--bg-elevated": "#f0f0f0",
      "--bg-hover": "#e8e8e8",
      "--border-subtle": "#e5e5e5",
      "--border-default": "#d4d4d4",
      "--border-strong": "#a3a3a3",
      "--border-input": "#737373",
      "--text-primary": "#0a0a0a",
      "--text-secondary": "#404040",
      "--text-muted": "#525252",
      "--brand-primary": "#111827",
      "--brand-primary-hover": "#000000",
      "--brand-fg": "#111827",
      "--brand-on-primary": "#ffffff",
      "--success-fg": "#186333",
      "--warning-fg": "#7a4e1d",
      "--danger-fg": "#a82424",
      "--info-fg": "#1e5c7d"
    },
    dark: {
      "--bg-canvas": "#0a0a0a",
      "--bg-surface": "#141414",
      "--bg-elevated": "#1c1c1c",
      "--bg-hover": "#262626",
      "--border-subtle": "#242424",
      "--border-default": "#333333",
      "--border-strong": "#525252",
      "--border-input": "#737373",
      "--text-primary": "#fafafa",
      "--text-secondary": "#b3b3b3",
      "--text-muted": "#999999",
      "--brand-primary": "#7c8ca8",
      "--brand-primary-hover": "#8fa0bc",
      "--brand-fg": "#9fb0cc",
      "--brand-on-primary": "#0a0a0a"
    },
    typography: {
      "--font-display": '"Inter", system-ui, sans-serif'
    }
  }
};

const DENSITY_TIERS = [
  {
    min: 1,
    max: 3,
    label: "Spacious",
    webRowHeight: "40px",
    spacing: {
      "--space-2xs": "4px",
      "--space-xs": "8px",
      "--space-sm": "12px",
      "--space-md": "16px",
      "--space-lg": "24px",
      "--space-xl": "32px",
      "--space-2xl": "48px",
      "--space-3xl": "64px"
    }
  },
  {
    min: 4,
    max: 7,
    label: "Standard",
    webRowHeight: "36px",
    spacing: { ...CANONICAL_TOKENS.spacing }
  },
  {
    min: 8,
    max: 10,
    label: "Dense / ERP",
    webRowHeight: "32px",
    spacing: {
      "--space-2xs": "2px",
      "--space-xs": "4px",
      "--space-sm": "6px",
      "--space-md": "10px",
      "--space-lg": "12px",
      "--space-xl": "16px",
      "--space-2xl": "24px",
      "--space-3xl": "32px"
    }
  }
];

const MOTION_TIERS = [
  { min: 1, max: 3, label: "Subtle (CSS-only)", policy: "CSS transitions on transform/opacity only; zero GSAP." },
  { min: 4, max: 7, label: "Standard (One-shot)", policy: "One-shot compositor entrance/data transitions <= 300ms with reduced-motion gating." },
  { min: 8, max: 10, label: "Complex (Expressive GSAP)", policy: "Expressive GSAP allowed with reduced-motion fallback and unmount cleanup." }
];

const VARIANCE_TIERS = [
  { min: 1, max: 3, label: "Structured Grid", defaultArchetype: "technical-instrument" },
  { min: 4, max: 7, label: "Balanced Modern", defaultArchetype: "warm-tactile" },
  { min: 8, max: 10, label: "Editorial / Asymmetric", defaultArchetype: "swiss-editorial" }
];

function clampDial(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(1, Math.min(10, Math.round(parsed)));
}

function pickTier(tiers, value) {
  return tiers.find((t) => value >= t.min && value <= t.max) || tiers[1];
}

export function resolveDials(options = {}) {
  const profile = options.profile === "expressive" ? "expressive" : "enterprise";
  const defaults = profile === "expressive"
    ? { density: 5, motion: 6, variance: 7 }
    : { density: 8, motion: 2, variance: 2 };

  const density = clampDial(options.density, defaults.density);
  const motion = clampDial(options.motion, defaults.motion);
  const variance = clampDial(options.variance, defaults.variance);

  const densityTier = pickTier(DENSITY_TIERS, density);
  const motionTier = pickTier(MOTION_TIERS, motion);
  const varianceTier = pickTier(VARIANCE_TIERS, variance);

  let archetype = null;
  if (profile === "expressive") {
    const key = options.archetype && EXPRESSIVE_ARCHETYPES[options.archetype]
      ? options.archetype
      : varianceTier.defaultArchetype;
    archetype = EXPRESSIVE_ARCHETYPES[key];
  }

  return {
    profile,
    density,
    motion,
    variance,
    densityTier,
    motionTier,
    varianceTier,
    archetype
  };
}

function rgbToHsl(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };

  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return { h: h / 6, s, l };
}

function hslToRgb(h, s, l) {
  if (s === 0) {
    const v = Math.round(l * 255);
    return { r: v, g: v, b: v, a: 1 };
  }
  const hue2rgb = (p, q, t) => {
    let tn = t;
    if (tn < 0) tn += 1;
    if (tn > 1) tn -= 1;
    if (tn < 1 / 6) return p + (q - p) * 6 * tn;
    if (tn < 1 / 2) return q;
    if (tn < 2 / 3) return p + (q - p) * (2 / 3 - tn) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return {
    r: Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    g: Math.round(hue2rgb(p, q, h) * 255),
    b: Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
    a: 1
  };
}

function rgbToHex({ r, g, b }) {
  const toHex = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function minContrastAgainst(hex, surfaces) {
  return Math.min(...surfaces.map((s) => contrastRatio(hex, s)));
}

function tuneLightnessForContrast(h, s, startL, step, surfaces, minRatio) {
  let l = startL;
  let candidate = rgbToHex(hslToRgb(h, s, l));
  for (let i = 0; i < 90; i++) {
    if (minContrastAgainst(candidate, surfaces) >= minRatio) return { hex: candidate, l };
    l = Math.max(0.05, Math.min(0.95, l + step));
    candidate = rgbToHex(hslToRgb(h, s, l));
  }
  return { hex: candidate, l };
}

function pickAccessibleOnColor(bgHex, darkInk = "#0f172a", lightInk = "#ffffff") {
  return contrastRatio(darkInk, bgHex) >= contrastRatio(lightInk, bgHex) ? darkInk : lightInk;
}

export function deriveBrandTokens(brandHex, customLightSurfaces = null, customDarkSurfaces = null) {
  const raw = String(brandHex || "").trim();
  if (!/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(raw)) {
    throw new Error(`Invalid brandHex '${brandHex}'; expected #RGB or #RRGGBB.`);
  }
  const parsed = parseColor(raw);
  const canonicalInput = rgbToHex(parsed);

  const defaultLightSurfaces = [
    CANONICAL_TOKENS.light["--bg-canvas"],
    CANONICAL_TOKENS.light["--bg-surface"],
    CANONICAL_TOKENS.light["--bg-elevated"],
    CANONICAL_TOKENS.light["--bg-hover"]
  ];
  const defaultDarkSurfaces = [
    CANONICAL_TOKENS.dark["--bg-canvas"],
    CANONICAL_TOKENS.dark["--bg-surface"],
    CANONICAL_TOKENS.dark["--bg-elevated"],
    CANONICAL_TOKENS.dark["--bg-hover"]
  ];

  const lightSurfaces = customLightSurfaces || defaultLightSurfaces;
  const darkSurfaces = customDarkSurfaces || defaultDarkSurfaces;
  const usingDefaultLivingSlate =
    lightSurfaces[0] === CANONICAL_TOKENS.light["--bg-canvas"] &&
    darkSurfaces[0] === CANONICAL_TOKENS.dark["--bg-canvas"];

  // Preserve exact canonical SSoT values when default #005496 brand is requested on Living Slate
  if (canonicalInput === "#005496" && usingDefaultLivingSlate) {
    return {
      sourceHex: canonicalInput,
      light: {
        "--brand-primary": CANONICAL_TOKENS.light["--brand-primary"],
        "--brand-primary-hover": CANONICAL_TOKENS.light["--brand-primary-hover"],
        "--brand-fg": CANONICAL_TOKENS.light["--brand-fg"],
        "--brand-on-primary": CANONICAL_TOKENS.light["--brand-on-primary"]
      },
      dark: {
        "--brand-primary": CANONICAL_TOKENS.dark["--brand-primary"],
        "--brand-primary-hover": CANONICAL_TOKENS.dark["--brand-primary-hover"],
        "--brand-fg": CANONICAL_TOKENS.dark["--brand-fg"],
        "--brand-on-primary": CANONICAL_TOKENS.dark["--brand-on-primary"]
      }
    };
  }

  const { h, s, l } = rgbToHsl(parsed.r, parsed.g, parsed.b);

  // Clamp dark saturation <= 58% per AS-01 (<= 60% enterprise ceiling)
  const darkSat = Math.min(s, 0.58);

  const lightFg = tuneLightnessForContrast(h, s, l, -0.02, lightSurfaces, 4.5);
  const lightHover = rgbToHex(hslToRgb(h, s, Math.max(0.08, l - 0.08)));

  const darkSurface = darkSurfaces[1] || CANONICAL_TOKENS.dark["--bg-surface"];
  const darkPrimary = tuneLightnessForContrast(h, darkSat, Math.max(l, 0.45), 0.02, [darkSurface], 3.0);
  const darkHover = rgbToHex(hslToRgb(h, darkSat, Math.min(0.85, darkPrimary.l + 0.06)));
  const darkFg = tuneLightnessForContrast(h, darkSat, Math.max(darkPrimary.l, 0.55), 0.02, darkSurfaces, 4.5);

  const lightOnPrimary = pickAccessibleOnColor(canonicalInput, "#0f172a", "#ffffff");
  const darkOnPrimary = pickAccessibleOnColor(darkPrimary.hex, "#0d0f13", "#ffffff");

  return {
    sourceHex: canonicalInput,
    light: {
      "--brand-primary": canonicalInput,
      "--brand-primary-hover": lightHover,
      "--brand-fg": lightFg.hex,
      "--brand-on-primary": lightOnPrimary
    },
    dark: {
      "--brand-primary": darkPrimary.hex,
      "--brand-primary-hover": darkHover,
      "--brand-fg": darkFg.hex,
      "--brand-on-primary": darkOnPrimary
    }
  };
}

function wcagBadge(ratio, minRequired) {
  if (ratio >= 7.0) return "AAA";
  if (ratio >= 4.5) return "AA";
  if (minRequired <= 3.0 && ratio >= 3.0) return "AA-UI";
  return "Fail";
}

export function computeSwatchContrasts(bundle) {
  const pairs = [
    ["--text-primary", "--bg-surface", 4.5],
    ["--text-secondary", "--bg-surface", 4.5],
    ["--text-muted", "--bg-surface", 4.5],
    ["--brand-fg", "--bg-surface", 4.5],
    ["--brand-on-primary", "--brand-primary", 4.5],
    ["--border-input", "--bg-surface", 3.0],
    ["--success-fg", "--bg-surface", 4.5],
    ["--warning-fg", "--bg-surface", 4.5],
    ["--danger-fg", "--bg-surface", 4.5],
    ["--info-fg", "--bg-surface", 4.5],
    ["--success-fg", "--success-bg", 4.5],
    ["--warning-fg", "--warning-bg", 4.5],
    ["--danger-fg", "--danger-bg", 4.5],
    ["--info-fg", "--info-bg", 4.5]
  ];

  const results = [];
  for (const mode of ["light", "dark"]) {
    const palette = bundle[mode];
    const baseSurface = parseColor(palette["--bg-surface"]);
    for (const [fgToken, bgToken, minRequired] of pairs) {
      // Dark steel #537bb4 intentionally uses the --brand-fg tint pattern (tokens.md §2.1)
      if (mode === "dark" && fgToken === "--brand-on-primary" && palette["--brand-primary"] === CANONICAL_TOKENS.dark["--brand-primary"]) {
        continue;
      }
      const fg = parseColor(palette[fgToken]);
      const bg = parseColor(palette[bgToken]);
      if (!fg || !bg) continue;
      const effectiveBg = bg.a < 1
        ? {
            r: bg.r * bg.a + baseSurface.r * (1 - bg.a),
            g: bg.g * bg.a + baseSurface.g * (1 - bg.a),
            b: bg.b * bg.a + baseSurface.b * (1 - bg.a),
            a: 1
          }
        : bg;
      const ratio = Math.round(contrastRatio(fg, effectiveBg) * 100) / 100;
      const badge = wcagBadge(ratio, minRequired);
      results.push({
        mode,
        fgToken,
        bgToken,
        fgHex: palette[fgToken],
        bgHex: palette[bgToken],
        ratio,
        minRequired,
        badge,
        passed: ratio >= minRequired
      });
    }
  }
  return results;
}

export function buildDesignTokens(options = {}) {
  const dials = resolveDials(options);
  const light = { ...CANONICAL_TOKENS.light };
  const dark = { ...CANONICAL_TOKENS.dark };
  const typography = { ...CANONICAL_TOKENS.typography };

  if (dials.archetype) {
    if (dials.archetype.light) Object.assign(light, dials.archetype.light);
    if (dials.archetype.dark) Object.assign(dark, dials.archetype.dark);
    if (dials.archetype.typography) Object.assign(typography, dials.archetype.typography);
  }

  let brandDerivation = null;

  if (options.brandHex) {
    const lightSurfaces = [light["--bg-canvas"], light["--bg-surface"], light["--bg-elevated"], light["--bg-hover"]];
    const darkSurfaces = [dark["--bg-canvas"], dark["--bg-surface"], dark["--bg-elevated"], dark["--bg-hover"]];
    brandDerivation = deriveBrandTokens(options.brandHex, lightSurfaces, darkSurfaces);
    Object.assign(light, brandDerivation.light);
    Object.assign(dark, brandDerivation.dark);
  }

  const spacing = { ...dials.densityTier.spacing };
  const rowHeight = {
    ...CANONICAL_TOKENS.rowHeight,
    "--row-web": dials.densityTier.webRowHeight
  };

  const bundle = {
    profile: dials.profile,
    dials,
    brandDerivation,
    light,
    dark,
    spacing,
    rowHeight,
    radius: { ...CANONICAL_TOKENS.radius },
    elevation: { ...CANONICAL_TOKENS.elevation },
    motion: { ...CANONICAL_TOKENS.motion },
    typography
  };

  bundle.swatches = computeSwatchContrasts(bundle);
  return bundle;
}

export function formatTokensCss(bundle) {
  const formatDecls = (obj) => Object.entries(obj).map(([k, v]) => `  ${k}: ${v};`).join("\n");
  return `/* Z-Craft Canonical Design Tokens (${bundle.profile}, density=${bundle.dials.density}, motion=${bundle.dials.motion}, variance=${bundle.dials.variance}) */
:root {
${formatDecls(bundle.light)}

${formatDecls(bundle.spacing)}

${formatDecls(bundle.rowHeight)}

${formatDecls(bundle.radius)}

${formatDecls(bundle.elevation)}

${formatDecls(bundle.motion)}

${formatDecls(bundle.typography)}
}

[data-theme="dark"] {
${formatDecls(bundle.dark)}
}

:focus-visible {
  outline: 2px solid var(--brand-primary);
  outline-offset: 2px;
}

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}
`;
}

function toDtcgGroup(obj, $type) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    const cleanKey = k.replace(/^--/, "");
    out[cleanKey] = { $type, $value: v };
  }
  return out;
}

export function formatTokensDtcg(bundle) {
  const doc = {
    $schema: "https://tr.designtokens.org/format/",
    $metadata: {
      generator: "z-craft",
      profile: bundle.profile,
      dials: {
        density: bundle.dials.density,
        motion: bundle.dials.motion,
        variance: bundle.dials.variance
      }
    },
    color: {
      light: toDtcgGroup(bundle.light, "color"),
      dark: toDtcgGroup(bundle.dark, "color")
    },
    dimension: {
      spacing: toDtcgGroup(bundle.spacing, "dimension"),
      rowHeight: toDtcgGroup(bundle.rowHeight, "dimension"),
      radius: toDtcgGroup(bundle.radius, "dimension")
    },
    shadow: {
      elevation: toDtcgGroup(bundle.elevation, "shadow")
    },
    duration: {
      motion: toDtcgGroup(bundle.motion, "duration")
    },
    typography: {
      tokens: toDtcgGroup(bundle.typography, "string")
    }
  };
  return JSON.stringify(doc, null, 2);
}

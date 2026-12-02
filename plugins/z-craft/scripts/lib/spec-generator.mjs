/**
 * UX Micro-Contract & State Matrix Generator with Inter-Plugin Mesh
 * Connects to z-gate (Helper Discovery) and z-brain (Episodic Gotchas),
 * evaluates declarative decision rules + quantitative dials, and supports
 * Master + Page Override persistence.
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { pathToFileURL } from "node:url";
import {
  EXPRESSIVE_ARCHETYPES,
  buildDesignTokens,
  formatTokensCss,
  formatTokensDtcg
} from "./design-tokens.mjs";

// Lazy load inter-plugin peers gracefully via Service Registry or dynamic locator
let findHelpers = null;
let searchKnowledge = null;

try {
  const { defaultServiceRegistry, autoBootstrapCoreServices } = await import("../../../../packages/z-runtime/src/service-registry.mjs");
  if (typeof autoBootstrapCoreServices === "function") {
    await autoBootstrapCoreServices(defaultServiceRegistry);
  }
  findHelpers = defaultServiceRegistry.get("IHelperDiscoveryService")?.findHelpers || null;
  searchKnowledge = defaultServiceRegistry.get("IKnowledgeEngine")?.searchKnowledge || null;
} catch {}

if (!findHelpers) {
  const homeDir = os.homedir();
  const gatePaths = [
    process.env.ZGATE_MODULE_PATH,
    path.resolve(homeDir, ".gemini", "config", "plugins", "z-gate", "scripts", "lib", "helper-discovery.mjs"),
    path.resolve(homeDir, ".zcode", "plugins", "z-gate", "scripts", "lib", "helper-discovery.mjs"),
    path.resolve(import.meta.dirname || path.dirname(new URL(import.meta.url).pathname), "..", "..", "..", "z-gate", "scripts", "lib", "helper-discovery.mjs")
  ].filter(Boolean);
  for (const p of gatePaths) {
    if (fs.existsSync(p)) {
      try {
        const m = await import(pathToFileURL(p).href);
        findHelpers = m.findHelpers;
        break;
      } catch {}
    }
  }
}

if (!searchKnowledge) {
  const homeDir = os.homedir();
  const brainPaths = [
    process.env.ZBRAIN_SEARCH_PATH,
    path.resolve(homeDir, ".gemini", "config", "plugins", "z-brain", "scripts", "lib", "search.mjs"),
    path.resolve(homeDir, ".zcode", "plugins", "z-brain", "scripts", "lib", "search.mjs"),
    path.resolve(import.meta.dirname || path.dirname(new URL(import.meta.url).pathname), "..", "..", "..", "z-brain", "scripts", "lib", "search.mjs")
  ].filter(Boolean);
  for (const p of brainPaths) {
    if (fs.existsSync(p)) {
      try {
        const m = await import(pathToFileURL(p).href);
        searchKnowledge = m.searchKnowledge;
        break;
      } catch {}
    }
  }
}

export const DOMAIN_PROFILES = [
  {
    id: "landing-marketing",
    domain: "Landing & Marketing",
    pattern: /\blanding(?:\s+page)?\b|\bmarketing\b|\bshowcase\b|\bportfolio\b|\bproduct\s+launch\b|\beditorial\b|\bhero\b/i,
    sampleEntityVi: "Mục nội dung",
    sampleEntityEn: "Section",
    sampleId: "HERO-01",
    isExpressive: true,
    ledgerImmutable: false
  },
  {
    id: "warehouse-inventory",
    domain: "Warehouse & Inventory",
    pattern: /kho|tồn\s*kho|kiểm\s*kê|stock|inventory|warehouse|vật\s*tư|nhập\s*xuất|\blot\b/i,
    sampleEntityVi: "Vật tư / Hàng hóa",
    sampleEntityEn: "Inventory item",
    sampleId: "INV-VT-1002",
    ledgerImmutable: true
  },
  {
    id: "accounting-finance",
    domain: "Accounting & Finance",
    pattern: /kế\s*toán|tiền|hóa\s*đơn|thu\s*chi|công\s*nợ|sổ\s*cái|invoice|payment|billing|ledger|finance/i,
    sampleEntityVi: "Chứng từ thanh toán",
    sampleEntityEn: "Payment record",
    sampleId: "PAY-2026-0891",
    ledgerImmutable: true
  },
  {
    id: "sales-orders",
    domain: "Sales & Orders",
    pattern: /bán\s*hàng|đơn\s*hàng|order|khách\s*hàng|customer|sales|checkout|báo\s*giá/i,
    sampleEntityVi: "Đơn đặt hàng",
    sampleEntityEn: "Order",
    sampleId: "ORD-2026-042",
    ledgerImmutable: true
  },
  {
    id: "executive-dashboard",
    domain: "Executive Dashboard",
    pattern: /dashboard|báo\s*cáo|thống\s*kê|chart|analytics|kpi|tổng\s*quan/i,
    sampleEntityVi: "Chỉ số KPI",
    sampleEntityEn: "KPI metric",
    sampleId: "KPI-REV-Q1",
    ledgerImmutable: false
  },
  {
    id: "approval-workflow",
    domain: "Approval & Workflow",
    pattern: /duyệt|phê\s*duyệt|approval|workflow|trình\s*ký|quy\s*trình/i,
    sampleEntityVi: "Phiếu trình duyệt",
    sampleEntityEn: "Approval request",
    sampleId: "APR-2026-118",
    ledgerImmutable: true
  },
  {
    id: "form-data-entry",
    domain: "Form & Data Entry",
    pattern: /\bform\b|biểu\s*mẫu|nhập\s*liệu|tạo\s*mới|cập\s*nhật|\bwizard\b|\beditor\b/i,
    sampleEntityVi: "Hồ sơ nhập liệu",
    sampleEntityEn: "Record",
    sampleId: "FRM-2026-019",
    ledgerImmutable: false
  },
  {
    id: "settings-admin",
    domain: "Settings & Admin",
    pattern: /cài\s*đặt|cấu\s*hình|phân\s*quyền|settings|admin|role|permission|user/i,
    sampleEntityVi: "Tham số cấu hình",
    sampleEntityEn: "Setting",
    sampleId: "CFG-SYS-007",
    ledgerImmutable: false
  }
];

const DEFAULT_DOMAIN_PROFILE = {
  id: "enterprise-management",
  domain: "Enterprise Management",
  sampleEntityVi: "Bản ghi",
  sampleEntityEn: "Item",
  sampleId: "ENT-2026-001",
  ledgerImmutable: false
};

export function detectLanguage(prompt, explicitLang) {
  if (explicitLang === "vi" || explicitLang === "en") return explicitLang;
  const text = String(prompt || "");
  if (/[\u00C0-\u024F\u1E00-\u1EFF]/.test(text)) return "vi";
  if (/\b(?:man hinh|ton kho|vat tu|hoa don|don hang|kiem ke|khach hang)\b/i.test(text)) return "vi";
  return "en";
}

export const DECISION_RULES = [
  {
    id: "must_have",
    signals: null,
    actions: [
      "constraint:four-state-matrix",
      "constraint:wcag-aa-contrast",
      "constraint:single-active-language",
      "constraint:action-verb-labels",
      "constraint:tabular-nums"
    ]
  },
  {
    id: "if_data_heavy",
    signals: /grid|table|bảng|danh\s*sách|báo\s*cáo|dashboard|ledger|thống\s*kê|10[,.]?000|large\s*dataset|kiểm\s*kê/i,
    actions: [
      "constraint:dense-row-bands",
      "constraint:server-pagination-virtualization",
      "constraint:zebra-off-by-default"
    ]
  },
  {
    id: "if_ledger_immutable",
    signals: /ledger|sổ|kho|tồn\s*kho|kiểm\s*kê|hóa\s*đơn|chứng\s*từ|audit|journal|order|đơn\s*hàng|duyệt/i,
    actions: ["constraint:ledger-immutability-no-hard-delete"]
  },
  {
    id: "if_vietnamese_input",
    signals: /[\u00C0-\u024F\u1E00-\u1EFF]|tiếng\s*việt|tìm\s*kiếm|nhập|lọc|search|filter|form/i,
    actions: ["constraint:ime-composition-guard", "constraint:text-layout-resilience"]
  },
  {
    id: "if_desktop_erp",
    signals: /winforms|wpf|xaml|devexpress|gridcontrol|gridview|desktop|erp/i,
    actions: [
      "constraint:desktop-row-24-28px",
      "constraint:devexpress-begin-end-update",
      "constraint:wpf-async-dispatcher"
    ]
  },
  {
    id: "if_mobile_touch",
    signals: /mobile|android|ios|compose|flutter|touch|tablet|điện\s*thoại/i,
    actions: ["constraint:touch-target-44-48"]
  },
  {
    id: "if_dark_mode",
    signals: /dark\s*mode|dark\s*theme|chế\s*độ\s*tối|nền\s*tối|obsidian/i,
    actions: ["mode:dark"]
  },
  {
    id: "if_expressive",
    signals: /landing|editorial|marketing|showcase|portfolio|consumer|expressive/i,
    actions: ["profile:expressive"]
  }
];

function resolveDomainProfile(prompt) {
  for (const profile of DOMAIN_PROFILES) {
    if (profile.pattern.test(prompt)) return profile;
  }
  return DEFAULT_DOMAIN_PROFILE;
}

export function evaluateDecisionRules(prompt, options = {}, domainProfile = DEFAULT_DOMAIN_PROFILE) {
  const cleanPrompt = String(prompt || "").trim();
  const activatedRules = [];
  const constraints = [];
  let inferredMode = options.mode === "dark" ? "dark" : "light";
  let inferredProfile = options.profile === "expressive" ? "expressive" : "enterprise";

  for (const rule of DECISION_RULES) {
    const matched =
      rule.id === "must_have" ||
      (rule.id === "if_ledger_immutable" && domainProfile.ledgerImmutable) ||
      (rule.id === "if_expressive" && domainProfile.isExpressive) ||
      (rule.signals && rule.signals.test(cleanPrompt));

    if (!matched) continue;

    activatedRules.push({ condition: rule.id, actions: [...rule.actions] });
    for (const action of rule.actions) {
      const [prefix, value] = action.split(":", 2);
      if (prefix === "constraint" && !constraints.includes(value)) {
        constraints.push(value);
      } else if (prefix === "mode" && !options.mode) {
        inferredMode = value;
      } else if (prefix === "profile" && !options.profile) {
        inferredProfile = value;
      }
    }
  }

  return { activatedRules, constraints, inferredMode, inferredProfile };
}

export function safeSlug(name, fallback = "default") {
  const raw = String(name || "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  if (!raw || raw === "." || raw === "..") return fallback;
  return raw;
}

function assertInside(baseDir, targetPath) {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  const rel = path.relative(resolvedBase, resolvedTarget);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Path traversal blocked: '${targetPath}' escapes '${resolvedBase}'.`);
  }
}

export function persistDesignSystem(spec, options = {}) {
  const baseDir = path.resolve(options.outputDir || options.cwd || process.cwd());
  const projectSlug = safeSlug(options.projectName || spec.domain || "default", "default");
  const rootDir = path.join(baseDir, "design-system", projectSlug);
  assertInside(baseDir, rootDir);
  fs.mkdirSync(rootDir, { recursive: true });

  const masterPath = path.join(rootDir, "MASTER.md");
  assertInside(baseDir, masterPath);

  let masterStatus = "created";
  if (fs.existsSync(masterPath) && !options.force) {
    masterStatus = "skipped_exists";
  } else {
    if (fs.existsSync(masterPath)) masterStatus = "overwritten";
    fs.writeFileSync(masterPath, formatMasterContract(spec, projectSlug), "utf8");
  }

  let pagePath = null;
  let pageStatus = null;
  if (options.page) {
    const pagesDir = path.join(rootDir, "pages");
    const pageSlug = safeSlug(options.page, "page");
    pagePath = path.join(pagesDir, `${pageSlug}.md`);
    assertInside(baseDir, pagePath);
    fs.mkdirSync(pagesDir, { recursive: true });
    fs.writeFileSync(pagePath, formatPageOverrideContract(spec, options.page, pageSlug), "utf8");
    pageStatus = "written";
  }

  const tokenFiles = [];
  const tokenFormat = options.tokenFormat || null;
  if (tokenFormat === "css" || tokenFormat === "both") {
    const cssPath = path.join(rootDir, "tokens.css");
    assertInside(baseDir, cssPath);
    const bundle = buildDesignTokens({
      profile: spec.profile,
      density: spec.dials?.density,
      motion: spec.dials?.motion,
      variance: spec.dials?.variance,
      brandHex: options.brandHex
    });
    fs.writeFileSync(cssPath, formatTokensCss(bundle), "utf8");
    tokenFiles.push(path.relative(baseDir, cssPath).replace(/\\/g, "/"));
  }
  if (tokenFormat === "dtcg" || tokenFormat === "both") {
    const dtcgPath = path.join(rootDir, "tokens.dtcg.json");
    assertInside(baseDir, dtcgPath);
    const bundle = buildDesignTokens({
      profile: spec.profile,
      density: spec.dials?.density,
      motion: spec.dials?.motion,
      variance: spec.dials?.variance,
      brandHex: options.brandHex
    });
    fs.writeFileSync(dtcgPath, formatTokensDtcg(bundle), "utf8");
    tokenFiles.push(path.relative(baseDir, dtcgPath).replace(/\\/g, "/"));
  }

  return {
    projectSlug,
    masterPath: path.relative(baseDir, masterPath).replace(/\\/g, "/"),
    masterStatus,
    pagePath: pagePath ? path.relative(baseDir, pagePath).replace(/\\/g, "/") : null,
    pageStatus,
    tokenFiles
  };
}

export function readMasterContract(masterPath) {
  if (!masterPath || !fs.existsSync(masterPath)) return null;
  try {
    const content = fs.readFileSync(masterPath, "utf8");
    const inherited = {};
    const profileMatch = content.match(/\*\*Profile:\*\*\s*`?(enterprise|expressive)`?\s*\((light|dark)\s+mode\)(?:\s*[—-]\s*Archetype:\s*\*\*([^*]+)\*\*)?/i);
    if (profileMatch) {
      inherited.profile = profileMatch[1].toLowerCase();
      inherited.mode = profileMatch[2].toLowerCase();
      if (profileMatch[3]) {
        const archName = profileMatch[3].trim().toLowerCase();
        const foundArch = Object.values(EXPRESSIVE_ARCHETYPES).find((a) => a.name.toLowerCase() === archName || a.id === archName);
        if (foundArch) inherited.archetype = foundArch.id;
      }
    }
    const dialsMatch = content.match(/Density\s*`(\d+)`.*?Motion\s*`(\d+)`.*?Variance\s*`(\d+)`/i);
    if (dialsMatch) {
      inherited.density = Number(dialsMatch[1]);
      inherited.motion = Number(dialsMatch[2]);
      inherited.variance = Number(dialsMatch[3]);
    }
    const brandMatch = content.match(/`--brand-primary`\s*\|\s*`(#[0-9a-fA-F]{3,6})`/);
    if (brandMatch) {
      inherited.brandHex = brandMatch[1];
    }
    return Object.keys(inherited).length > 0 ? inherited : null;
  } catch {
    return null;
  }
}

export function generateMicroSpec(prompt, options = {}) {
  const cleanPrompt = (prompt || "").trim();
  const cwd = options.cwd || process.cwd();
  const domainProfile = resolveDomainProfile(cleanPrompt);
  const { domain, sampleId } = domainProfile;
  const language = detectLanguage(cleanPrompt, options.language || options.lang);
  const sampleEntity = language === "vi" ? domainProfile.sampleEntityVi : domainProfile.sampleEntityEn;

  let inheritedFromMaster = false;
  let effectiveOptions = { ...options };
  if (options.persist && options.page && !options.force) {
    const baseDir = path.resolve(options.outputDir || cwd);
    const projectSlug = safeSlug(options.projectName || domain || "default", "default");
    const masterPath = path.join(baseDir, "design-system", projectSlug, "MASTER.md");
    const masterData = readMasterContract(masterPath);
    if (masterData) {
      inheritedFromMaster = true;
      const explicitDefined = {};
      for (const [k, v] of Object.entries(options)) {
        if (v !== undefined) explicitDefined[k] = v;
      }
      effectiveOptions = { ...masterData, ...explicitDefined };
    }
  }

  const rulesEval = evaluateDecisionRules(cleanPrompt, effectiveOptions, domainProfile);
  const tokenBundle = buildDesignTokens({
    profile: rulesEval.inferredProfile,
    density: effectiveOptions.density,
    motion: effectiveOptions.motion,
    variance: effectiveOptions.variance,
    archetype: effectiveOptions.archetype,
    brandHex: effectiveOptions.brandHex
  });

  // 1. Inter-Plugin Mesh: Query z-gate for reusable helpers
  let reusableAssets = [];
  if (typeof findHelpers === "function") {
    try {
      const helperResults = findHelpers({ query: cleanPrompt, directory: cwd, maxMatches: 4 });
      if (Array.isArray(helperResults)) {
        reusableAssets = helperResults.map((h) => ({
          method: h.method,
          class: h.class,
          file: h.file,
          isExtension: h.isExtension,
          hint: h.doc || `Reuse ${h.class}.${h.method}() instead of hand-rolling custom logic (R_REUSE).`
        }));
      }
    } catch {}
  }

  // 2. Inter-Plugin Mesh: Query z-brain for historical gotchas
  let historicalGotchas = [];
  if (typeof searchKnowledge === "function") {
    try {
      const atoms = searchKnowledge({ query: cleanPrompt, limit: 3 });
      if (Array.isArray(atoms)) {
        historicalGotchas = atoms.map((a) => ({
          id: a.id,
          problem: a.question,
          fix: a.gotcha_fix || a.answer
        }));
      }
    } catch {}
  }

  const edgeCases = [
    {
      scenario: "High Volume Data (10,000+ records)",
      mitigation: "Server-side pagination + row virtualization to maintain 60 FPS."
    },
    {
      scenario: "Long Text / Cell Overflow",
      mitigation: "Apply truncate (text-ellipsis) with hover tooltip."
    },
    {
      scenario: "Mobile / Responsive Viewport",
      mitigation: "Collapse wide table into structured key-value list cards."
    }
  ];

  if (rulesEval.constraints.includes("ime-composition-guard")) {
    edgeCases.push({
      scenario: "Vietnamese IME Composition Safety",
      mitigation: "Guard Enter/shortcut handlers with `!e.isComposing && e.keyCode !== 229` so Telex/VNI input never submits prematurely."
    });
  }

  if (rulesEval.constraints.includes("ledger-immutability-no-hard-delete")) {
    edgeCases.push({
      scenario: "Ledger Immutability (ERP Invariant)",
      mitigation: "Forbid hard Delete on ledger/stock/audit records; expose Deactivate (Ngừng sử dụng) or Archive with blast-radius confirmation."
    });
  }

  if (rulesEval.constraints.includes("text-layout-resilience")) {
    edgeCases.push({
      scenario: "Text Layout Resilience (Vietnamese Expansion)",
      mitigation: "Allocate ~30% width headroom with `min-w-0`, wrapping headers, and `truncate` + title tooltip."
    });
  }

  const isExpressiveView = tokenBundle.profile === "expressive" || Boolean(domainProfile.isExpressive);
  const emptyMessage = language === "vi"
    ? `Clear message: "Không tìm thấy ${sampleEntity.toLowerCase()} nào".`
    : `Clear message: "No ${sampleEntity.toLowerCase()} found."`;
  const emptyCta = language === "vi"
    ? "Provide actionable CTA button (e.g. 'Tạo mới' or 'Xóa bộ lọc')."
    : "Provide actionable CTA button (e.g. 'Create New' or 'Clear Filters').";
  const retryAction = language === "vi" ? "'Thử lại'" : "'Retry'";

  const defaultRequirements = isExpressiveView
    ? [
        `Hero and editorial hierarchy with clear primary focal anchor using ${tokenBundle.dials.archetype?.name || "coherent"} surface and typography tokens.`,
        "Responsive section rhythm with at most 1 primary CTA above the fold and single-level containment.",
        "Preserve WCAG >= 4.5:1 contrast, visible :focus-visible outline, and one-shot compositor motion."
      ]
    : [
        "Display data table / card grid with strict pagination (default 20 items/page).",
        "Include primary sortable columns and status badges.",
        `Visual density: Compact row height (${tokenBundle.rowHeight["--row-desktop"]} desktop / ${tokenBundle.rowHeight["--row-web"]} web), crisp 1px borders.`
      ];

  const loadingRequirements = isExpressiveView
    ? [
        "Render section and media skeleton placeholders preserving exact aspect ratios and layout bounds (CLS < 0.1).",
        "FORBIDDEN: Blank white screen or layout-shifting spinner.",
        "Respect prefers-reduced-motion on all loading transitions."
      ]
    : [
        "Render skeleton rows with subtle pulse animation matching exact table columns.",
        "FORBIDDEN: Blank white screen or single generic spinning circle.",
        "Preserve filter bar layout during fetch."
      ];

  const spec = {
    title: `UX Micro-Contract: ${cleanPrompt.slice(0, 60)}${cleanPrompt.length > 60 ? "..." : ""}`,
    domain,
    language,
    prompt: cleanPrompt,
    profile: tokenBundle.profile,
    mode: rulesEval.inferredMode,
    dials: {
      density: tokenBundle.dials.density,
      densityLabel: tokenBundle.dials.densityTier.label,
      motion: tokenBundle.dials.motion,
      motionLabel: tokenBundle.dials.motionTier.label,
      variance: tokenBundle.dials.variance,
      varianceLabel: tokenBundle.dials.varianceTier.label,
      archetype: tokenBundle.dials.archetype?.name || null
    },
    activatedRules: rulesEval.activatedRules,
    constraints: rulesEval.constraints,
    tokenSummary: {
      brandPrimary: tokenBundle[rulesEval.inferredMode]["--brand-primary"],
      bgCanvas: tokenBundle[rulesEval.inferredMode]["--bg-canvas"],
      bgSurface: tokenBundle[rulesEval.inferredMode]["--bg-surface"],
      webRowHeight: tokenBundle.rowHeight["--row-web"],
      desktopRowHeight: tokenBundle.rowHeight["--row-desktop"]
    },
    stateMatrix: {
      defaultState: {
        name: "Populated / Normal State",
        requirements: defaultRequirements
      },
      loadingState: {
        name: "Loading / Async State",
        requirements: loadingRequirements
      },
      emptyState: {
        name: "Zero Data / Empty State",
        requirements: [
          emptyMessage,
          isExpressiveView
            ? "Provide fallback narrative/preview content so the section never collapses into an empty box."
            : "Distinguish between 'No data exists yet' vs 'No search/filter match'.",
          emptyCta
        ]
      },
      errorState: {
        name: "Error / Network Failure State",
        requirements: [
          "Non-destructive error banner or card stating cause + next action (AS-11).",
          `Include explicit single-language ${retryAction} action button (never bilingual parentheticals).`,
          "Never leak raw stack traces or unformatted HTTP 500 dumps to the user."
        ]
      }
    },
    edgeCases,
    reusableAssets,
    historicalGotchas,
    antiSlopChecklist: [
      "[ ] Flat solid surfaces mapped strictly to tokens (--bg-canvas, --bg-surface, --border-default, --brand-primary; AS-01, AS-06)",
      "[ ] Neutral black elevation only (--elevation-0/1/overlay), visible :focus-visible outline, and WCAG >= 4.5:1 contrast (AS-02, AS-08, AS-09)",
      "[ ] Single-level card containment (no nested <Card><Card>) and at most 1 primary CTA per quadrant (AS-S1)",
      "[ ] Plain verb-first single-language copy, 16px icons without emoji chrome, and real click handlers (AS-05, AS-11, AS-I1)",
      `[ ] Sample data uses realistic domain identifiers (e.g. ${sampleId}) with right-aligned tabular-nums`
    ]
  };

  if (reusableAssets.length > 0) {
    spec.antiSlopChecklist.push(`[ ] Reused existing codebase helper(s): ${reusableAssets.map((a) => a.method).join(", ")}`);
  }

  if (options.persist) {
    spec.persistence = persistDesignSystem(spec, {
      cwd,
      outputDir: options.outputDir,
      projectName: options.projectName,
      page: options.page,
      force: options.force,
      tokenFormat: effectiveOptions.tokenFormat,
      brandHex: effectiveOptions.brandHex
    });
    spec.persistence.inheritedFromMaster = inheritedFromMaster;
  }

  if (options.format === "markdown") {
    return formatSpecAsMarkdown(spec);
  }

  return spec;
}

function formatMasterContract(spec, projectSlug) {
  return `# Master Design System Contract (${projectSlug})

- **Profile:** \`${spec.profile}\` (${spec.mode} mode)${spec.dials.archetype ? ` — Archetype: **${spec.dials.archetype}**` : ""}
- **Dials (1–10):** Density \`${spec.dials.density}\` (${spec.dials.densityLabel}) | Motion \`${spec.dials.motion}\` (${spec.dials.motionLabel}) | Variance \`${spec.dials.variance}\` (${spec.dials.varianceLabel})
- **Active Constraints:** ${spec.constraints.map((c) => `\`${c}\``).join(", ")}

## Canonical Token Anchors

| Role | Token | Resolved Value |
| :--- | :--- | :--- |
| Brand Accent | \`--brand-primary\` | \`${spec.tokenSummary.brandPrimary}\` |
| Canvas | \`--bg-canvas\` | \`${spec.tokenSummary.bgCanvas}\` |
| Surface | \`--bg-surface\` | \`${spec.tokenSummary.bgSurface}\` |
| Web Row Height | \`--row-web\` | \`${spec.tokenSummary.webRowHeight}\` |
| Desktop Row Height | \`--row-desktop\` | \`${spec.tokenSummary.desktopRowHeight}\` |

## Mandatory 4-State Matrix

| State | Requirements & Invariants |
| :--- | :--- |
| **1. Populated** | ${spec.stateMatrix.defaultState.requirements.join(" ")} |
| **2. Loading** | ${spec.stateMatrix.loadingState.requirements.join(" ")} |
| **3. Empty** | ${spec.stateMatrix.emptyState.requirements.join(" ")} |
| **4. Error** | ${spec.stateMatrix.errorState.requirements.join(" ")} |

## Software Craftsmanship Checklist
${spec.antiSlopChecklist.join("\n")}
`;
}

function formatPageOverrideContract(spec, pageName, pageSlug) {
  const sections = [
    `# Page Override: ${pageName} (\`${pageSlug}\`)`,
    ``,
    `> Inherits \`../MASTER.md\`; only deviations below override the Master contract.`,
    ``,
    `- **Domain:** ${spec.domain}`,
    `- **Prompt:** *"${spec.prompt}"*`,
    `- **Activated Rules:** ${spec.activatedRules.map((r) => `\`${r.condition}\``).join(", ")}`,
    `- **Page Constraints:** ${spec.constraints.map((c) => `\`${c}\``).join(", ")}`,
    ``,
    `## Edge Case Defenses`,
    ...spec.edgeCases.map((e) => `- **${e.scenario}**: ${e.mitigation}`)
  ];

  if (spec.reusableAssets.length > 0) {
    sections.push("", "## Reusable Helpers (z-gate)", ...spec.reusableAssets.map((a) => `- \`${a.class}.${a.method}()\` (${a.file}) — ${a.hint}`));
  }

  if (spec.historicalGotchas.length > 0) {
    sections.push("", "## Historical Gotchas (z-brain)", ...spec.historicalGotchas.map((g) => `- **[#${g.id}]** ${g.problem} -> ${g.fix}`));
  }

  return sections.join("\n") + "\n";
}

function formatSpecAsMarkdown(spec) {
  let md = `# ${spec.title}
**Domain:** ${spec.domain} | **Profile:** \`${spec.profile}\` (${spec.mode})  
**Dials:** Density \`${spec.dials.density}/10\` (${spec.dials.densityLabel}) • Motion \`${spec.dials.motion}/10\` (${spec.dials.motionLabel}) • Variance \`${spec.dials.variance}/10\` (${spec.dials.varianceLabel})${spec.dials.archetype ? ` • Archetype: **${spec.dials.archetype}**` : ""}  
**Vibe Prompt:** *"${spec.prompt}"*

---

### 1. Mandatory UI State Matrix

| State | Requirements & Invariants |
| :--- | :--- |
| **1. Populated (Default)** | ${spec.stateMatrix.defaultState.requirements.join("<br>• ")} |
| **2. Loading (Skeleton)** | ${spec.stateMatrix.loadingState.requirements.join("<br>• ")} |
| **3. Empty (Zero State)** | ${spec.stateMatrix.emptyState.requirements.join("<br>• ")} |
| **4. Error (Failure)** | ${spec.stateMatrix.errorState.requirements.join("<br>• ")} |

---

### 2. Edge Case Defenses & Activated Rules
**Activated Rules:** ${spec.activatedRules.map((r) => `\`${r.condition}\``).join(", ")}
${spec.edgeCases.map((e) => `- **${e.scenario}**: ${e.mitigation}`).join("\n")}
`;

  let nextSection = 3;

  if (spec.reusableAssets && spec.reusableAssets.length > 0) {
    md += `\n---

### ${nextSection++}. Reusable Codebase Assets (R_REUSE • z-gate)
> [!TIP]
> The following helpers already exist in the codebase. **Reuse them** rather than writing redundant hand-rolled logic:

| Method | Class | Location | Hint |
| :--- | :--- | :--- | :--- |
${spec.reusableAssets.map((a) => `| \`${a.method}\` | \`${a.class}\` | \`${a.file}\` | ${a.hint} |`).join("\n")}
`;
  }

  if (spec.historicalGotchas && spec.historicalGotchas.length > 0) {
    md += `\n---

### ${nextSection++}. Historical Failure Modes & Gotchas (z-brain)
> [!WARNING]
> Historical lessons recorded for this domain. Avoid repeating these past regressions:

${spec.historicalGotchas.map((g) => `- **[#${g.id}] ${g.problem}** › Fix: *${g.fix}*`).join("\n")}
`;
  }

  md += `\n---

### ${nextSection}. Software Craftsmanship Checklist
${spec.antiSlopChecklist.join("\n")}
`;

  if (spec.persistence) {
    md += `\n---

### Persisted Design System
- **MASTER:** \`${spec.persistence.masterPath}\` (${spec.persistence.masterStatus})${spec.persistence.pagePath ? `\n- **Page Override:** \`${spec.persistence.pagePath}\` (${spec.persistence.pageStatus})` : ""}${spec.persistence.tokenFiles.length > 0 ? `\n- **Token Exports:** ${spec.persistence.tokenFiles.map((f) => `\`${f}\``).join(", ")}` : ""}
`;
  }

  return md;
}

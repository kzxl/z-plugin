/**
 * Z-Probe Advisory User-Simulation & Design Proposal Engine
 * Detects feature archetypes and context profiles, builds persona-grounded
 * user-friction briefs with Design DNA priors, runs anti-bloat Skeptic checks,
 * and compiles a bounded, human-selectable Proposal Matrix.
 */

import { loadCapability } from './capability-loader.mjs';

export const ADVISORY_AXES = Object.freeze([
  'UX_EFFICIENCY',
  'UX_ONBOARDING',
  'UX_ERROR_RECOVERY',
  'UX_FEEDBACK_VISIBILITY',
  'WORKFLOW_COMPLETENESS',
  'ERGONOMICS_CLI_API',
  'UI_LAYOUT_DENSITY',
  'UI_VISUAL_HIERARCHY'
]);

export const ADVISOR_PERSPECTIVES = Object.freeze([
  'OPERATOR_EFFICIENCY',
  'FIRST_TIME_USER',
  'RECOVERY_SAFETY',
  'UI_VISUAL_CRAFT',
  'ALT_PERSPECTIVE'
]);

export const ADVISORY_OUTCOMES = Object.freeze([
  'ACCEPTED',
  'ACCEPTED_MODIFIED',
  'DEFERRED',
  'REJECTED_CONTEXT',
  'REJECTED_BLOAT'
]);

const ARCHETYPE_RULES = [
  {
    archetype: 'HIGH_VOLUME_GRID',
    patterns: [
      /\b(DataGridView|GridView|GridControl|DataGrid|TableView|VirtualList|pagination|pageSize|bulkSelect|rowsPerPage)\b/i,
      /\b(filter|sort|search|inlineEdit|KeyDown|Shortcut|HotKey)\b/i
    ]
  },
  {
    archetype: 'CRUD_MASTER_DETAIL',
    patterns: [
      /\b(MasterDetail|DetailView|Items|LineItems|OrderLines|InvoiceLines|ChildRows|SubItems)\b/i,
      /\b(Create|Update|Delete|SaveChanges|AddRow|RemoveRow)\b/
    ]
  },
  {
    archetype: 'DESTRUCTIVE_ACTION',
    patterns: [
      /\b(Delete|Remove|Purge|Destroy|Drop|Revoke|CancelOrder|VoidInvoice|HardDelete|rmSync|unlinkSync)\b/i,
      /\b(confirm|ConfirmDialog|MessageBoxButtons\.YesNo|AreYouSure)\b/i
    ]
  },
  {
    archetype: 'LONG_RUNNING_JOB',
    patterns: [
      /\b(BackgroundWorker|ProgressBar|IProgress|ReportProgress|CancellationToken|Task\.Run|Worker|JobQueue|Polling|Spinner)\b/i,
      /\b(batch|bulkExport|exportRows|importRows|importData|bulkImport|migrate|syncJob)\b/i
    ]
  },
  {
    archetype: 'STATE_APPROVAL',
    patterns: [
      /\b(Approve|Reject|Submit|Draft|Pending|Posted|Locked|WorkflowState|StatusTransition|ApproveAsync)\b/i
    ]
  },
  {
    archetype: 'CLI_WORKFLOW',
    patterns: [
      /\b(process\.argv|parseArgs|commander|yargs|cac|cliparse|console\.log|console\.error|process\.exitCode|stdin|stdout)\b/i,
      /(?:^|[\\/])cli\.(mjs|js|ts|py|cs)$/i
    ]
  },
  {
    archetype: 'MCP_TOOL_API',
    patterns: [
      /\b(tools\/list|tools\/call|inputSchema|jsonrpc|McpServer|FastMCP|@app\.(get|post|put|delete)|MapPost|MapGet)\b/i
    ]
  },
  {
    archetype: 'FORM_DATA_ENTRY',
    patterns: [
      /\b(TextBox|ComboBox|DateEdit|SpinEdit|TextField|FormGroup|useForm|ValidationError|onSubmit|handleSubmit|checkout)\b/i
    ]
  },
  {
    archetype: 'EXTERNAL_SYNC_IMPORT',
    patterns: [
      /\b(csv|xlsx|excel|webhook|fetch\(|HttpClient|axios|retry|syncData|importRows|upload)\b/i
    ]
  },
  {
    archetype: 'DASHBOARD_METRICS',
    patterns: [
      /\b(kpi|metricCard|summaryCard|statCard|dashboard|chart)\b/i
    ]
  },
  {
    archetype: 'FILTER_TOOLBAR',
    patterns: [
      /\b(filterBar|filterToolbar|searchInput|filterModal|openFilterModal|filterSelect|inlineFilter)\b/i,
      /data-inline-filter/i
    ]
  },
  {
    archetype: 'MODAL_DIALOG_FLOW',
    patterns: [
      /role\s*=\s*["']dialog["']|modal-backdrop|<dialog|ModalDialog|openModal|showDialog|openFilterModal/i
    ]
  },
  {
    archetype: 'SETTINGS_PANEL',
    patterns: [
      /\b(settingsPanel|preferences|configForm|toggleSwitch)\b/i
    ]
  },
  {
    archetype: 'REST_API_ENDPOINT',
    patterns: [
      /\b(?:app|router|server)\.(?:get|post|put|patch|delete)\s*\(/,
      /\[Http(?:Get|Post|Put|Patch|Delete)\b|@(?:Get|Post|Put|Patch|Delete)Mapping\b|@RestController\b|\bMapPost\b|\bMapGet\b|@(?:app|router)\.(?:get|post|put|patch|delete)\b/
    ]
  },
  {
    archetype: 'BACKGROUND_JOB',
    patterns: [
      /\b(Hangfire|BackgroundService|IHostedService|node-cron|cron\.schedule|setInterval|queue\.process|Bull\b|Sidekiq|Celery|@scheduled|startJob|runJob)\b/i
    ]
  },
  {
    archetype: 'DB_MIGRATION',
    patterns: [
      /\b(migrationBuilder|knex\.schema|queryInterface|ALTER\s+TABLE|CREATE\s+TABLE|ADD\s+COLUMN|DROP\s+COLUMN)\b/i,
      /(?:^|[\\/])(?:migrations?|alembic[\\/]versions|db[\\/]migrate)[\\/]/i
    ]
  }
];

/**
 * Detects universal feature archetypes from target files, source contents, and prompt.
 * @param {{ targetFiles?: string[], contentByFile?: Record<string, string>, prompt?: string }} params
 */
export function detectFeatureArchetypes({ targetFiles = [], contentByFile = {}, prompt = '' } = {}) {
  const files = Array.isArray(targetFiles) ? targetFiles : [];
  const promptText = String(prompt || '');
  const detected = new Map();

  for (const rule of ARCHETYPE_RULES) {
    let hits = 0;
    const refs = new Set();

    for (const file of files) {
      const text = `${file}\n${contentByFile[file] || ''}`;
      let fileMatched = false;
      for (const re of rule.patterns) {
        if (re.test(text)) {
          hits += 1;
          fileMatched = true;
        }
      }
      if (fileMatched) refs.add(file);
    }

    if (promptText) {
      for (const re of rule.patterns) {
        if (re.test(promptText)) {
          hits += 1;
        }
      }
    }

    if (hits > 0) {
      const confidence = Number(Math.min(0.98, 0.45 + hits * 0.15).toFixed(2));
      detected.set(rule.archetype, {
        archetype: rule.archetype,
        confidence,
        sample_refs: [...refs].slice(0, 4)
      });
    }
  }

  if (detected.size === 0) {
    return [{ archetype: 'GENERAL', confidence: 0.4, sample_refs: files.slice(0, 3) }];
  }

  return [...detected.values()].sort((a, b) => b.confidence - a.confidence);
}

/**
 * Infers normalized platform, audience, and risk profile from code/prompt, allowing explicit overrides.
 */
export function inferContextProfile({
  cwd = '',
  targetFiles = [],
  contentByFile = {},
  prompt = '',
  explicitContext = {}
} = {}) {
  const files = Array.isArray(targetFiles) ? targetFiles : [];
  const corpus = [
    cwd,
    prompt,
    ...files,
    ...files.map((f) => String(contentByFile[f] || '').slice(0, 4000))
  ].join('\n');

  let platform = 'web_saas';
  if (/\b(DevExpress|WinForms|System\.Windows\.Forms|DataGridView|GridControl|Form\.cs|WPF|Window\.xaml)\b/i.test(corpus)) {
    platform = 'desktop_erp';
  } else if (/\b(ReactNative|Flutter|SwiftUI|UIKit|JetpackCompose|MobileApp|BottomSheet|TouchTarget|iOS|Android)\b/i.test(corpus) || /\bmobile\b/i.test(prompt)) {
    platform = 'mobile';
  } else if (/\b(process\.argv|parseArgs|cli\.mjs|mcp-server|stdin|stdout|argparse|cobra|clap)\b/i.test(corpus) || files.some((f) => /(?:^|[\\/])cli\./i.test(f))) {
    platform = 'cli';
  } else if (/\b(export\s+(async\s+)?function|module\.exports|SdkClient|Library|Helper)\b/i.test(corpus) && !/\b(tsx|jsx|html|css|Form|Page|Component)\b/i.test(corpus)) {
    platform = 'api_lib';
  }

  let audience = 'operator';
  if (platform === 'cli' || platform === 'api_lib' || /\b(developer|sdk|mcp|cli|endpoint|schema|token)\b/i.test(prompt)) {
    audience = 'developer';
  } else if (platform === 'desktop_erp' || /\b(erp|accounting|warehouse|invoice|inventory|ledger|staff|admin)\b/i.test(corpus)) {
    audience = 'operator';
  } else if (platform === 'mobile' || /\b(consumer|customer|checkout|cart|guest_checkout|public_user|signup|onboarding|b2c|shopper)\b/i.test(corpus)) {
    audience = 'public_consumer';
  }

  let risk_profile = 'operational';
  if (/\b(invoice|ledger|payment|billing|price|amount|tax|stock|balance|transfer|refund|currency|decimal|transaction)\b/i.test(corpus)) {
    risk_profile = 'financial';
  } else if (/\b(preview|sandbox|draft|search|filter|theme|export|report|prototype)\b/i.test(corpus)) {
    risk_profile = 'exploratory';
  }

  return {
    platform: String(explicitContext?.platform || platform).toLowerCase(),
    audience: String(explicitContext?.audience || audience).toLowerCase(),
    risk_profile: String(explicitContext?.risk_profile || risk_profile).toLowerCase()
  };
}

const UI_FILE_EXT_RE = /\.(html|htm|jsx|tsx|vue|svelte|xaml|razor|css)$/i;
const UI_LINTABLE_EXT_RE = /\.(html|htm|css|scss|less|jsx|tsx|vue|svelte|xaml|razor|cs)$/i;
const STYLE_ONLY_EXT_RE = /\.(css|scss|less)$/i;
const CSHARP_UI_RE = /\.(cs|vb)$/i;

function isUiFile(file, content) {
  if (UI_FILE_EXT_RE.test(file)) return true;
  if (CSHARP_UI_RE.test(file) && /\b(Form|GridView|DataGridView|Window|UserControl)\b/.test(content)) {
    return true;
  }
  return false;
}

/**
 * Strips HTML, block, and JS/C# line comments while preserving exact newlines
 * so 1-based source line anchors remain accurate.
 * @param {string} content
 * @returns {string}
 */
export function stripUiComments(content) {
  const maskNewlines = (m) => m.replace(/[^\r\n]/g, ' ');
  return String(content || '')
    .replace(/<!--[\s\S]*?-->/g, maskNewlines)
    .replace(/\/\*[\s\S]*?\*\//g, maskNewlines)
    .replace(/(^|[^:\\])\/\/[^\r\n]*/gm, (m, prefix) => `${prefix}${m.slice(prefix.length).replace(/[^\r\n]/g, ' ')}`);
}

function findFirstLine(content, regex) {
  const lines = String(content || '').split(/\r?\n/);
  const re = new RegExp(regex.source, regex.flags.replace('g', ''));
  for (let i = 0; i < lines.length; i += 1) {
    if (re.test(lines[i])) return i + 1;
  }
  return 1;
}

/**
 * Optionally runs z-craft's anti-slop linter against UI target files without hard-coupling.
 * @param {string} cwd
 * @param {string[]} targetFiles
 */
export async function fetchOptionalCraftLint(cwd, targetFiles = []) {
  const uiFiles = (Array.isArray(targetFiles) ? targetFiles : [])
    .filter((f) => UI_LINTABLE_EXT_RE.test(String(f || '')));
  if (uiFiles.length === 0) return null;

  try {
    const mod = await loadCapability('capability:ui-craftsmanship', { from: import.meta.url });
    if (!mod || typeof mod.lintUiFiles !== 'function') return null;

    const results = mod.lintUiFiles(uiFiles, cwd) || [];
    if (results.length === 0) return null;

    let totalScore = 0;
    let errorCount = 0;
    let warningCount = 0;
    const findings = [];

    for (const r of results) {
      totalScore += Number(r.score ?? 100);
      errorCount += Number(r.errorCount ?? 0);
      warningCount += Number(r.warningCount ?? 0);
      for (const v of r.violations || []) {
        if (findings.length >= 8) break;
        findings.push({
          file: r.file,
          line: v.line || 1,
          rule: v.rule || v.id || 'CRAFT',
          severity: v.severity || 'warning',
          message: String(v.message || v.detail || '').slice(0, 140)
        });
      }
    }

    return {
      files_linted: results.length,
      avg_score: Number((totalScore / results.length).toFixed(1)),
      error_count: errorCount,
      warning_count: warningCount,
      findings
    };
  } catch {
    return null;
  }
}

/**
 * Extracts deterministic UX/UI structural FACT signals grounded in UI source files.
 * Supports comment-aware scanning, cross-file CSS/component capabilities, and +-5 line proximity checks.
 * @param {{ targetFiles?: string[], contentByFile?: Record<string, string> }} params
 */
export function extractUiStructuralSignals({ targetFiles = [], contentByFile = {} } = {}) {
  const files = Array.isArray(targetFiles) ? targetFiles : [];
  const cleanedByFile = {};
  const uiFiles = [];

  for (const file of files) {
    const raw = String(contentByFile[file] || '');
    if (!raw || !isUiFile(file, raw)) continue;
    cleanedByFile[file] = stripUiComments(raw);
    uiFiles.push(file);
  }

  if (uiFiles.length === 0) return [];

  const allCleanedValues = Object.values(cleanedByFile);
  const sharedHasTabularNums = allCleanedValues.some((c) => /(tabular-nums|font-variant-numeric)/i.test(c));
  const sharedHasFocusVisible = allCleanedValues.some((c) => /:focus-visible\b/i.test(c));
  const sharedHasKeyboard = allCleanedValues.some((c) =>
    /(?:\b(?:on)?keydown\b|\b(?:Preview)?KeyDown\b|\b(?:KeyBinding|InputBindings|ProcessCmdKey|ShortcutKeys|KeyPreview|HotKey|useHotkeys)\b)/i.test(c)
  );
  const sharedHasLoading = allCleanedValues.some((c) => /(skeleton|loading-state|aria-busy)/i.test(c));
  const sharedHasEmpty = allCleanedValues.some((c) => /(empty-state|no-results|no-records)/i.test(c));
  const sharedHasErrorRetry = allCleanedValues.some((c) => /(error-state|onRetry|\bretry\b)/i.test(c));
  const sharedHasInlineFilter = allCleanedValues.some((c) => /(inline-filter|inlineFilter|data-inline-filter)/i.test(c));
  const sharedHasUndo = allCleanedValues.some((c) => /\b(undo|restore|softDelete)\b/i.test(c));

  const signals = [];
  const tableRe = /(<table\b|GridView|DataGrid)/i;
  const numericMoneyRe = /\b(amount|price|total|qty|balance|currency)\b|\$(?!\{)|[€£¥₫]/i;
  const modalFilterRe = /\b(filterModal|openFilterModal|FilterDialog|showFilterDialog)\b/i;
  const destructiveRe = /\b(deleteOrder|deleteRow|voidInvoice|removeRow)\b/i;
  const hardConfirmRe = /window\.confirm|\.splice\s*\(|hardDelete/i;
  const btnControlTokenRe = /(?:<(?:button|Button|a|input|SimpleButton|ToolStripButton|IconButton|ActionButton)\b|role\s*=\s*["']button["']|\b(?:onClick|onclick|@click)\s*=|Click\s*\+=|\bnew\s+(?:Button|SimpleButton)\b)/;
  const isPrimaryBtnLine = (line) => /\bbtn-primary\b/.test(line) || (btnControlTokenRe.test(line) && /\b(Approve|Save)\b/.test(line));
  const isDangerBtnLine = (line) => /\bbtn-danger\b/.test(line) || (btnControlTokenRe.test(line) && /\b(Delete|Void)\b/.test(line));
  const interactiveUiRe = /<table\b|GridView|DataGrid|GridControl|<(?:button|input|select|textarea|form)\b|\b(?:onClick|onclick|@click|filterModal|openFilterModal)\b/i;
  const decoRe = /linear-gradient\(|box-shadow:\s*0\s+(?:1[6-9]|2\d)px|[📊💰🚀✨🔥⚡]/u;

  for (const file of uiFiles) {
    const content = cleanedByFile[file];

    // 1. Data table with numeric/money values lacking tabular-nums across batch
    if (tableRe.test(content) && numericMoneyRe.test(content) && !sharedHasTabularNums) {
      const line = findFirstLine(content, tableRe);
      signals.push({
        epistemic_class: 'FACT',
        signal_id: 'MISSING_TABULAR_NUMS_ON_TABLE',
        axis_category: 'UI_VISUAL_HIERARCHY',
        archetype: 'HIGH_VOLUME_GRID',
        source_ref: `${file}:${line}`,
        detail: 'Numeric/currency table lacks tabular-nums alignment (columns jitter visually when scanning totals/quantities).'
      });
    }

    // 2. Modal filter bottleneck without inline filter bar across batch
    if (modalFilterRe.test(content) && !sharedHasInlineFilter) {
      const line = findFirstLine(content, modalFilterRe);
      signals.push({
        epistemic_class: 'FACT',
        signal_id: 'MODAL_FILTER_BOTTLENECK',
        axis_category: 'UX_EFFICIENCY',
        archetype: 'FILTER_TOOLBAR',
        source_ref: `${file}:${line}`,
        detail: 'Filtering is hidden inside a modal dialog without an inline filter bar.'
      });
    }

    // 3. Destructive action using window.confirm / hard delete without undo or soft-delete
    if (destructiveRe.test(content) && hardConfirmRe.test(content) && !sharedHasUndo) {
      const line = findFirstLine(content, hardConfirmRe) || findFirstLine(content, destructiveRe);
      signals.push({
        epistemic_class: 'FACT',
        signal_id: 'DESTRUCTIVE_WITHOUT_SAFE_RECOVERY',
        axis_category: 'UX_ERROR_RECOVERY',
        archetype: 'DESTRUCTIVE_ACTION',
        source_ref: `${file}:${line}`,
        detail: 'Destructive delete/void handler relies on blocking confirm/hard delete with no undo or soft-delete recovery.'
      });
    }

    // 4. Primary and destructive buttons adjacent within +-5 lines without visual separator (skip CSS rules / <style> blocks)
    if (!STYLE_ONLY_EXT_RE.test(file)) {
      const markupOnly = content.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, (m) => m.replace(/[^\r\n]/g, ' '));
      const lines = markupOnly.split(/\r?\n/);
      for (let i = 0; i < lines.length; i += 1) {
        if (!isDangerBtnLine(lines[i])) continue;
        const start = Math.max(0, i - 5);
        const end = Math.min(lines.length - 1, i + 5);
        const windowLines = lines.slice(start, end + 1);
        const windowText = windowLines.join('\n');
        if (
          windowLines.some(isPrimaryBtnLine) &&
          !/(action-divider|btn-group-separated|data-action-separated)/.test(windowText)
        ) {
          signals.push({
            epistemic_class: 'FACT',
            signal_id: 'ADJACENT_PRIMARY_DESTRUCTIVE_BUTTONS',
            axis_category: 'UI_LAYOUT_DENSITY',
            archetype: 'DESTRUCTIVE_ACTION',
            source_ref: `${file}:${i + 1}`,
            detail: 'Primary (Approve/Save) and destructive (Delete/Void) actions appear within 5 lines without visual separation.'
          });
          break;
        }
      }
    }

    // 5. Missing 4-state coverage on data views (Loading, Empty, Error+Retry across batch)
    if (tableRe.test(content)) {
      const missingStates = [];
      if (!sharedHasLoading) missingStates.push('Loading');
      if (!sharedHasEmpty) missingStates.push('Empty');
      if (!sharedHasErrorRetry) missingStates.push('Error+Retry');
      if (missingStates.length > 0) {
        const line = findFirstLine(content, tableRe);
        signals.push({
          epistemic_class: 'FACT',
          signal_id: 'MISSING_4STATE_COVERAGE',
          axis_category: 'UX_FEEDBACK_VISIBILITY',
          archetype: 'HIGH_VOLUME_GRID',
          source_ref: `${file}:${line}`,
          detail: `Data view is missing UI states: ${missingStates.join(', ')}.`
        });
      }
    }

    // 6. Excessive decorative chrome (heavy gradients/shadows or chrome emoji)
    if (decoRe.test(content)) {
      const line = findFirstLine(content, decoRe);
      signals.push({
        epistemic_class: 'FACT',
        signal_id: 'EXCESSIVE_CHROME_OR_DECORATION',
        axis_category: 'UI_VISUAL_HIERARCHY',
        archetype: 'DASHBOARD_METRICS',
        source_ref: `${file}:${line}`,
        detail: 'Contains decorative gradients, heavy shadows, or chrome emoji that reduce dense ERP readability.'
      });
    }

    // 7. Missing keyboard access (on interactive markup/code) or suppressed focus outline without :focus-visible
    const isStyleOnly = STYLE_ONLY_EXT_RE.test(file);
    const killsOutline = /outline:\s*(?:none|0)\b/i.test(content);
    const missingKb = !isStyleOnly && interactiveUiRe.test(content) && !sharedHasKeyboard;
    const missingFocusRing = killsOutline && !sharedHasFocusVisible;
    if (missingKb || missingFocusRing) {
      const line = missingFocusRing ? findFirstLine(content, /outline:\s*(?:none|0)\b/i) : 1;
      signals.push({
        epistemic_class: 'FACT',
        signal_id: 'MISSING_KEYBOARD_ACCESS',
        axis_category: 'UX_EFFICIENCY',
        archetype: 'HIGH_VOLUME_GRID',
        source_ref: `${file}:${line}`,
        detail: missingKb && missingFocusRing
          ? 'No keyboard shortcut handling (keydown) and focus outline is suppressed without :focus-visible.'
          : missingKb
            ? 'Interactive UI lacks keyboard shortcut handling (keydown/KeyDown).'
            : 'Focus outline is disabled without a visible :focus-visible indicator.'
      });
    }
  }

  return signals;
}

const BACKEND_FILE_RE = /\.(mjs|cjs|js|ts|py|cs|java|go|rb|php|sql)$/i;
const TEST_FILE_RE = /(?:^|[\\/])(?:tests?|__tests__|specs?)[\\/]|\.(?:test|spec)\.[a-z]+$/i;

/**
 * Extracts deterministic backend/API structural FACT signals (non-UI files only):
 * write endpoints without idempotency, unbounded list endpoints, error-detail leaks,
 * background jobs without retry/cancel, and migrations without rollback.
 * Mirrors extractUiStructuralSignals: every signal is anchored to `file:line`, and batch-level
 * capabilities (e.g. an idempotency helper in a sibling file) suppress the signal.
 * @param {{ targetFiles?: string[], contentByFile?: Record<string, string> }} params
 */
export function extractBackendStructuralSignals({ targetFiles = [], contentByFile = {} } = {}) {
  const files = (Array.isArray(targetFiles) ? targetFiles : []).filter(
    (f) => BACKEND_FILE_RE.test(f) && !UI_FILE_EXT_RE.test(f) && !TEST_FILE_RE.test(f) && contentByFile[f]
  );
  if (files.length === 0) return [];

  const cleaned = {};
  for (const f of files) {
    const raw = String(contentByFile[f] || '');
    if (isUiFile(f, raw)) continue;
    cleaned[f] = stripUiComments(raw);
  }
  const backendFiles = Object.keys(cleaned);
  const all = Object.values(cleaned);

  const sharedIdem = all.some((c) => /\b(idempot\w*|Idempotency-Key|ON\s+CONFLICT|upsert|dedupe|clientRequestId|requestId)\b/i.test(c));
  const sharedRetry = all.some((c) => /\b(retry|retries|backoff|maxAttempts|attempts)\b/i.test(c));
  const sharedCancel = all.some((c) => /\b(AbortSignal|AbortController|CancellationToken|clearInterval|signal\.aborted|stopJob|shutdown)\b/i.test(c));

  // Route registration only: `map.get(` / `stmt.get(` are not endpoints, so the receiver must look like an app/router.
  const postRe = /(?:\b(?:app|router|server|api|routes?|fastify)\.post\s*\(|\[HttpPost|@PostMapping|\bMapPost\b|@\w+\.post\b)/;
  const getRe = /(?:\b(?:app|router|server|api|routes?|fastify)\.get\s*\(|\[HttpGet|@GetMapping|\bMapGet\b|@\w+\.get\b)/;
  const httpContextRe = /\b(?:res|response|reply|ctx)\.(?:status|send|json|end|writeHead|write)\b|\bIActionResult\b|\bActionResult\b|\bControllerBase\b|\bHttpResponse\b|\bFastAPI\b|\bjsonify\b|\bHTTPException\b/;
  const responseLeakCall = '(?:send|json|write|end|StatusCode|BadRequest|Problem|Content|Ok|jsonify|HTTPException|abort)';
  // A job is a timer/worker that does external work; a bare poll timer calling a local function is not.
  const timerWorkRe = /\b(?:await|fetch|post|push|send|publish|upload|sync)\b/i;
  const moneyRe = /\b(orders?|payments?|invoices?|checkout|charges?|transfers?|refunds?|bookings?|reservations?)\b/i;
  const unboundedRe = /(?:\.findAll\s*\(\s*\)|\.find\s*\(\s*\)|\.all\s*\(\s*\)|\bgetAll\w*\s*\(|\.ToList\s*\(\s*\)|SELECT\s+\*\s+FROM|\.listAll\s*\()/i;
  const pagingRe = /\b(limit|offset|pageSize|page_size|nextCursor|cursor|take|skip|Take|Skip|LIMIT|OFFSET)\b/;
  const jobRe = /\b(setInterval|cron\.schedule|BackgroundService|Hangfire|queue\.process|startJob|runJob|BackgroundScheduler|scheduled_job|add_job|shared_task|schedule\.every|celery)\b/;
  const migrationContentRe = /\b(ALTER\s+TABLE|CREATE\s+TABLE|migrationBuilder|knex\.schema|queryInterface)\b/i;
  const rollbackRe = /(?:^|\n)\s*--\s*(?:down|rollback)\b|\b(Down\s*\(|exports\.down|async\s+down|def\s+downgrade|ROLLBACK)\b/i;

  const signals = [];
  for (const file of backendFiles) {
    const content = cleaned[file];

    if (postRe.test(content) && moneyRe.test(content) && !sharedIdem) {
      signals.push({
        epistemic_class: 'FACT',
        signal_id: 'WRITE_ENDPOINT_WITHOUT_IDEMPOTENCY',
        axis_category: 'UX_ERROR_RECOVERY',
        archetype: 'REST_API_ENDPOINT',
        source_ref: `${file}:${findFirstLine(content, postRe)}`,
        detail: 'Write endpoint for orders/payments has no idempotency key or unique constraint: a double submit or client retry creates duplicates.'
      });
    }

    if (getRe.test(content) && unboundedRe.test(content) && !pagingRe.test(content)) {
      signals.push({
        epistemic_class: 'FACT',
        signal_id: 'LIST_ENDPOINT_WITHOUT_PAGINATION',
        axis_category: 'ERGONOMICS_CLI_API',
        archetype: 'REST_API_ENDPOINT',
        source_ref: `${file}:${findFirstLine(content, unboundedRe)}`,
        detail: 'List endpoint returns the full collection with no limit/offset/cursor: payload and latency grow with data.'
      });
    }

    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length && httpContextRe.test(content); i += 1) {
      const m = /\bcatch\s*\(\s*(?:[\w.]+\s+)?(\w+)\s*\)|\bexcept\b[^\n]*\bas\s+(\w+)/.exec(lines[i]);
      if (!m) continue;
      const name = m[1] || m[2];
      const windowText = lines.slice(i, i + 7).join('\n');
      const leakRe = new RegExp(`\\b${responseLeakCall}\\s*\\([^\\n]*\\b${name}\\s*\\.\\s*(?:message|Message|stack|StackTrace|detail)\\b|\\b${responseLeakCall}\\s*\\([^\\n]*\\bstr\\(\\s*${name}\\s*\\)`);
      if (leakRe.test(windowText)) {
        signals.push({
          epistemic_class: 'FACT',
          signal_id: 'ERROR_DETAIL_LEAK',
          axis_category: 'UX_FEEDBACK_VISIBILITY',
          archetype: 'REST_API_ENDPOINT',
          source_ref: `${file}:${i + 1}`,
          detail: 'Error handler returns the raw exception message/stack to the caller instead of a stable error code and safe message.'
        });
        break;
      }
    }

    const timerIdx = lines.findIndex((l) => /\bsetInterval\b/.test(l));
    // Window ends at the line closing the timer call (`}, ms)`), so later unrelated code is not scanned.
    let timerEnd = timerIdx + 1;
    if (timerIdx >= 0) {
      const closeIdx = lines.findIndex((l, i) => i > timerIdx && /^\s*\}\s*,\s*[\w.*\s]+\)\s*;?\s*$/.test(l));
      timerEnd = closeIdx >= 0 && closeIdx - timerIdx <= 12 ? closeIdx + 1 : timerIdx + 5;
    }
    const isWorkTimer = timerIdx >= 0 && timerWorkRe.test(lines.slice(timerIdx, timerEnd).join('\n'));
    const hasNamedJob = /\b(cron\.schedule|BackgroundService|IHostedService|Hangfire|queue\.process|startJob|runJob|BackgroundScheduler|scheduled_job|add_job|shared_task|schedule\.every)\b/.test(content);
    if ((hasNamedJob || isWorkTimer) && (!sharedRetry || !sharedCancel)) {
      const missing = [!sharedRetry ? 'retry/backoff' : null, !sharedCancel ? 'cancel/shutdown' : null].filter(Boolean);
      signals.push({
        epistemic_class: 'FACT',
        signal_id: 'JOB_WITHOUT_RETRY_OR_CANCEL',
        axis_category: 'WORKFLOW_COMPLETENESS',
        archetype: 'BACKGROUND_JOB',
        source_ref: `${file}:${findFirstLine(content, jobRe)}`,
        detail: `Background job has no ${missing.join(' and ')}: a transient failure drops work silently and the job cannot be stopped cleanly.`
      });
    }

    const isMigration = /(?:^|[\\/])(?:migrations?|alembic[\\/]versions|db[\\/]migrate)[\\/]/i.test(file) || migrationContentRe.test(content);
    if (isMigration && /(?:^|[\\/])(?:migrations?|alembic[\\/]versions|db[\\/]migrate)[\\/]|\.sql$/i.test(file) && !rollbackRe.test(content)) {
      signals.push({
        epistemic_class: 'FACT',
        signal_id: 'MIGRATION_WITHOUT_ROLLBACK',
        axis_category: 'UX_ERROR_RECOVERY',
        archetype: 'DB_MIGRATION',
        source_ref: `${file}:${findFirstLine(content, migrationContentRe)}`,
        detail: 'Migration has no down/rollback step: a bad release cannot be reverted without hand-written SQL.'
      });
    }
  }

  return signals;
}

const SIGNAL_PROPOSALS = Object.freeze({
  MISSING_TABULAR_NUMS_ON_TABLE: {
    title: 'Align numeric columns with tabular-nums',
    pattern_key: 'tabular_nums_numeric_columns',
    severity: 0.35,
    perspective: 'UI_VISUAL_CRAFT',
    trade_off: 'One CSS rule; no layout cost. Right-align money columns too.',
    goal: 'Scan a column of totals to spot a wrong amount',
    impact: 'Digits jitter, totals are misread, reviewers slow down'
  },
  MODAL_FILTER_BOTTLENECK: {
    title: 'Inline filter bar with keyboard focus shortcut',
    pattern_key: 'inline_filter_keyboard_shortcut',
    severity: 0.55,
    perspective: 'OPERATOR_EFFICIENCY',
    trade_off: 'Uses one toolbar row; saves 3 clicks per lookup.',
    goal: 'Find one order among hundreds repeatedly during the day',
    impact: 'Every lookup costs a modal round trip; operators fall back to scrolling'
  },
  DESTRUCTIVE_WITHOUT_SAFE_RECOVERY: {
    title: 'Soft delete with undo instead of confirm-and-gone',
    pattern_key: 'soft_delete_with_undo',
    severity: 0.8,
    perspective: 'RECOVERY_SAFETY',
    trade_off: 'Needs a deleted flag and an undo toast; removes the blocking confirm.',
    goal: 'Remove a wrong row without risking real data',
    impact: 'A mis-click deletes data permanently; users distrust the screen'
  },
  ADJACENT_PRIMARY_DESTRUCTIVE_BUTTONS: {
    title: 'Separate the destructive action from the primary action',
    pattern_key: 'separate_destructive_action',
    severity: 0.6,
    perspective: 'UI_VISUAL_CRAFT',
    trade_off: 'Slightly wider action bar; far fewer wrong clicks.',
    goal: 'Save the form without touching Delete',
    impact: 'Adjacent Save/Delete buttons invite mis-clicks on a financial record'
  },
  MISSING_4STATE_COVERAGE: {
    title: 'Loading, empty and error-with-retry states for the data view',
    pattern_key: 'four_state_data_view',
    severity: 0.55,
    perspective: 'FIRST_TIME_USER',
    trade_off: 'Three small states; prevents blank-screen ambiguity.',
    goal: 'Know whether the list is loading, empty, or broken',
    impact: 'A blank table is read as "no data" when the request failed'
  },
  EXCESSIVE_CHROME_OR_DECORATION: {
    title: 'Flat, dense surface instead of decorative gradients',
    pattern_key: 'flat_dense_surface',
    severity: 0.3,
    perspective: 'UI_VISUAL_CRAFT',
    trade_off: 'Less visual flair; more rows per screen.',
    goal: 'Read many records quickly',
    impact: 'Decoration competes with data and lowers density'
  },
  MISSING_KEYBOARD_ACCESS: {
    title: 'Keyboard-first navigation (shortcuts, visible focus)',
    pattern_key: 'keyboard_first_navigation',
    severity: 0.5,
    perspective: 'OPERATOR_EFFICIENCY',
    trade_off: 'A small shortcut map to document; large speedup for repeat users.',
    goal: 'Enter 50+ orders a day without leaving the keyboard',
    impact: 'Mouse round trips on every record; focus is invisible'
  },
  WRITE_ENDPOINT_WITHOUT_IDEMPOTENCY: {
    title: 'Idempotency key on the order create endpoint',
    pattern_key: 'idempotency_key_on_write',
    severity: 0.85,
    perspective: 'RECOVERY_SAFETY',
    trade_off: 'Client sends a key; server keeps keys for a short window.',
    goal: 'Submit an order once even if the network hiccups',
    impact: 'Double submit or retry creates duplicate orders and double stock reservation'
  },
  LIST_ENDPOINT_WITHOUT_PAGINATION: {
    title: 'Paginated list contract (limit + cursor)',
    pattern_key: 'paginated_list_contract',
    severity: 0.6,
    perspective: 'OPERATOR_EFFICIENCY',
    trade_off: 'Clients must handle pages; payload size becomes bounded.',
    goal: 'Open the order list quickly at any data size',
    impact: 'Latency and memory grow with the table until the screen stalls'
  },
  ERROR_DETAIL_LEAK: {
    title: 'Stable error contract (code + safe message)',
    pattern_key: 'structured_error_contract',
    severity: 0.65,
    perspective: 'FIRST_TIME_USER',
    trade_off: 'Needs an error-code list; internal detail goes to logs only.',
    goal: 'Understand what failed and what to do next',
    impact: 'Callers see raw exceptions: confusing for users and a leak of internals'
  },
  JOB_WITHOUT_RETRY_OR_CANCEL: {
    title: 'Retry with backoff and clean cancellation for the background job',
    pattern_key: 'job_retry_and_cancel',
    severity: 0.7,
    perspective: 'RECOVERY_SAFETY',
    trade_off: 'A little scheduler code; no more silently dropped work.',
    goal: 'Sync pending orders reliably',
    impact: 'One transient failure loses a batch; the timer cannot be stopped on shutdown'
  },
  MIGRATION_WITHOUT_ROLLBACK: {
    title: 'Add a rollback (down) step to the migration',
    pattern_key: 'migration_with_rollback',
    severity: 0.7,
    perspective: 'RECOVERY_SAFETY',
    trade_off: 'Write and test the down script once.',
    goal: 'Revert a bad release quickly',
    impact: 'Rollback needs hand-written SQL under pressure'
  }
});

/**
 * Seeds branch-ready proposals from deterministic signals so advisor mode is useful even before
 * the model adds its own hypotheses (and so evaluations can run without an LLM).
 * @param {Array<object>} signals ui_signals + backend_signals
 * @returns {Array<object>} hypotheses for zprobe_branch
 */
export function signalsToHypotheses(signals = []) {
  const seen = new Set();
  const out = [];
  for (const s of signals) {
    const spec = SIGNAL_PROPOSALS[s.signal_id];
    if (!spec) continue;
    const key = `${s.signal_id}:${s.source_ref}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: `sig_${String(s.signal_id).toLowerCase()}_${out.length + 1}`,
      title: spec.title,
      mechanism: s.detail,
      axis_category: s.axis_category,
      perspective: spec.perspective,
      archetype: s.archetype,
      pattern_key: spec.pattern_key,
      trade_off: spec.trade_off,
      source_ref: s.source_ref,
      producer_type: 'STATIC_SCANNER',
      epistemic_class: 'FACT',
      severity: spec.severity ?? 0.5,
      failure_chain: {
        t0_trigger: spec.goal,
        t1_fault_state: s.detail,
        t2_cascading_impact: spec.impact
      },
      falsification_criterion: `Do you want "${spec.title}" in the current scope?`
    });
  }
  return out;
}

/**
 * Builds persona-driven advisory simulation briefs grounded in real code anchors and Design DNA priors.
 */
export function buildAdvisorBriefs({
  scan = {},
  contextProfile = {},
  detectedArchetypes = [],
  dnaPriors = { prefer: [], avoid: [], blocked_by_scope: 0 },
  brainDecisions = [],
  uiSignals = [],
  backendSignals = [],
  uiSnapshot = null,
  craftLint = null,
  sessionId = '',
  compact = true
} = {}) {
  const anchors = Array.isArray(scan.anchors) ? scan.anchors : [];
  const targetFiles = Array.isArray(scan.target_files) ? scan.target_files : [];
  const sampleRefs = [
    ...new Set([
      ...uiSignals.map((s) => s.source_ref).filter(Boolean),
      ...backendSignals.map((s) => s.source_ref).filter(Boolean),
      ...anchors.map((a) => a.source_ref).filter(Boolean),
      ...targetFiles
    ])
  ].slice(0, 8);

  const personas = [
    {
      perspective: 'OPERATOR_EFFICIENCY',
      role: 'High-Frequency Power User & Speed Optimizer',
      focus_axes: ['UX_EFFICIENCY', 'ERGONOMICS_CLI_API', 'WORKFLOW_COMPLETENESS'],
      mandate:
        'Simulate a repeat user doing this task 50+ times/day. Find clicks, modal interruptions, missing shortcuts/batching, or repetitive typing that slow down flow.',
      is_wildcard: false
    },
    {
      perspective: 'FIRST_TIME_USER',
      role: 'First-Time User & Clarity Seeker',
      focus_axes: ['UX_ONBOARDING', 'UX_FEEDBACK_VISIBILITY'],
      mandate:
        'Simulate a first-time user with zero tribal knowledge. Find silent failures, ambiguous empty/loading states, hidden flags, or confusing defaults.',
      is_wildcard: false
    },
    {
      perspective: 'RECOVERY_SAFETY',
      role: 'Mistake-Prone User & Recovery Advocate',
      focus_axes: ['UX_ERROR_RECOVERY', 'WORKFLOW_COMPLETENESS'],
      mandate:
        'Simulate accidental clicks, partial input loss, double submits, or mid-workflow errors. Propose undo/draft/idempotency/clear recovery paths.',
      is_wildcard: false
    },
    {
      perspective: 'UI_VISUAL_CRAFT',
      role: 'UI Information Hierarchy & Layout Density Reviewer',
      focus_axes: ['UI_LAYOUT_DENSITY', 'UI_VISUAL_HIERARCHY'],
      mandate:
        'Inspect information hierarchy, numeric alignment (tabular-nums), primary vs destructive action grouping, 4-state completeness, and anti-slop density.',
      is_wildcard: false
    },
    {
      perspective: 'ALT_PERSPECTIVE',
      role: 'Contrarian Design Challenger (Max 1 Slot)',
      focus_axes: [...ADVISORY_AXES],
      mandate:
        'Offer at most ONE high-leverage alternative perspective that challenges habitual assumptions (e.g., simplifying or inverting the workflow) with explicit trade-off.',
      is_wildcard: true
    }
  ];

  const knownPatternKeys = [
    ...new Set([
      ...(dnaPriors.prefer || []).map((p) => p.pattern_key).filter(Boolean),
      ...(dnaPriors.avoid || []).map((a) => a.pattern_key).filter(Boolean)
    ])
  ];

  // The surface response already carries detected_archetypes, ui_signals, backend_signals, craft_lint and
  // design_dna_priors at top level. Compact briefs (default) do not repeat them: ~half of the payload was duplicates.
  const duplicated = compact
    ? {}
    : {
        detected_archetypes: detectedArchetypes,
        ui_signals: uiSignals,
        ...(backendSignals.length ? { backend_signals: backendSignals } : {}),
        ...(craftLint ? { craft_lint: craftLint } : {})
      };

  return {
    session_id: sessionId || null,
    context_profile: contextProfile,
    sample_refs: sampleRefs,
    ...duplicated,
    ...(uiSnapshot ? { ui_snapshot: uiSnapshot } : {}),
    dna_priors_summary: {
      prefer_count: dnaPriors.prefer?.length || 0,
      avoid_count: dnaPriors.avoid?.length || 0,
      blocked_by_scope: dnaPriors.blocked_by_scope || 0,
      known_pattern_keys: knownPatternKeys,
      ...(compact ? {} : { prefer: dnaPriors.prefer || [], avoid: dnaPriors.avoid || [] }),
      cold_start_brain_decisions: brainDecisions
    },
    rules: [
      'Anchor every proposal to a concrete source_ref from the workspace, or mark epistemic_class="UNKNOWN" with a clarification question.',
      'Tag each proposal with archetype, pattern_key, and trade_off so user choices can transfer cleanly across apps.',
      'Respect learned AVOID anti-preferences unless explicitly justified inside the single ALT_PERSPECTIVE wildcard slot.',
      'Keep failure_chain grounded as: t0_trigger (User Goal) -> t1_fault_state (Current Friction/Gap) -> t2_cascading_impact (Workaround/Error/Abandonment).'
    ],
    personas
  };
}

/**
 * Generates an Anti-Bloat & Analogous-Fit blind Skeptic prompt for advisor proposals.
 */
export function buildAdvisorSkepticPrompt({
  sessionId,
  blindEnvelopes = [],
  contextProfile = {},
  avoidAtoms = [],
  embedEnvelopes = false
} = {}) {
  const avoidSummary = avoidAtoms.length > 0
    ? avoidAtoms.map((a) => `- ${a.pattern_key} (${a.archetype}): ${a.rationale}`).join('\n')
    : '(none yet)';

  const lines = [
    `Review session ${sessionId} (${blindEnvelopes.length} user-simulation proposals) as an Anti-Bloat & Analogous-Fit Skeptic.`,
    `Target context: platform=${contextProfile.platform || 'any'}, audience=${contextProfile.audience || 'any'}, risk=${contextProfile.risk_profile || 'operational'}.`,
    'Learned user anti-preferences (AVOID):',
    avoidSummary,
    'For each envelope check:',
    '1. Already Exists: Does the codebase already provide this capability or shortcut?',
    '2. YAGNI / Bloat: Does UI/code complexity outweigh real user gain, or violate learned AVOID patterns?',
    '3. Analogous Fit: If adapted from another platform/app, do the preconditions actually hold in this context?',
    'Return zprobe_challenge(action="verdict") with SUPPORTED, CONTESTED, or FALSIFIED + concrete counterexample/broken_link.'
  ];
  if (embedEnvelopes) {
    lines.push('Blind Envelopes JSON:');
    lines.push(JSON.stringify(blindEnvelopes));
  } else {
    lines.push('Inspect the sibling blind_envelopes array in this response.');
  }
  return lines.join('\n');
}

/**
 * Compiles surviving advisor proposals into a bounded decision matrix (<= maxProposals, max 1 wildcard).
 */
export function compileAdvisorPlan({
  session,
  nodes = [],
  edges = [],
  contextProfile = {},
  maxProposals = 5
} = {}) {
  const cap = Math.max(1, Math.min(10, Number(maxProposals) || 5));
  const excluded = [];
  const candidates = [];

  const convCounts = new Map();
  for (const edge of edges) {
    if (edge.relation === 'MERGES_WITH' && edge.target_id) {
      convCounts.set(edge.target_id, (convCounts.get(edge.target_id) || 0) + 1);
    }
  }

  for (const n of nodes) {
    if (n.lifecycle === 'FALSIFIED' || n.lifecycle === 'DEDUP_MERGED') {
      excluded.push({ node_id: n.id, title: n.title, lifecycle: n.lifecycle });
      continue;
    }
    candidates.push(n);
  }

  candidates.sort((a, b) => Number(b.priority_score) - Number(a.priority_score));

  const selected = [];
  let wildcardUsed = false;

  for (const node of candidates) {
    if (selected.length >= cap) break;
    const vars = node.variables && typeof node.variables === 'object' ? node.variables : {};
    const isWildcard = Boolean(vars.is_wildcard || vars._perspective === 'ALT_PERSPECTIVE');
    if (isWildcard) {
      if (wildcardUsed) {
        excluded.push({ node_id: node.id, title: node.title, lifecycle: 'WILDCARD_SLOT_CAPPED' });
        continue;
      }
      wildcardUsed = true;
    }

    const chain = vars._failure_chain || null;
    selected.push({
      rank: selected.length + 1,
      node_id: node.id,
      title: node.title,
      axis_category: node.axis_category,
      epistemic_class: node.epistemic_class,
      lifecycle: node.lifecycle,
      priority_score: node.priority_score,
      source_ref: node.source_ref || '(unanchored)',
      archetype: vars.archetype || 'GENERAL',
      pattern_key: vars.pattern_key || '',
      trade_off: vars.trade_off || '',
      is_wildcard: isWildcard,
      tag: isWildcard ? '[Alt Perspective]' : '[DNA Aligned]',
      transferred_from_atom_id: vars.transferred_from_atom_id || null,
      dna_matched_prefer: vars._dna_matched_prefer || [],
      dna_matched_avoid: vars._dna_matched_avoid || [],
      convergence_merges: convCounts.get(node.id) || 0,
      user_goal: chain?.t0_trigger || '',
      current_gap: chain?.t1_fault_state || node.mechanism,
      expected_impact: chain?.t2_cascading_impact || '',
      verification_question: node.falsification_criterion || 'Do you want this behavior in the current scope?'
    });
  }

  return {
    session_id: session.id,
    mode: 'advisor',
    framework: session.framework,
    context_profile: contextProfile,
    total_candidates: candidates.length,
    proposed_count: selected.length,
    excluded_count: excluded.length,
    proposals: selected,
    excluded,
    decision_options: [...ADVISORY_OUTCOMES]
  };
}

/**
 * Formats an advisor proposal matrix as concise Markdown for human review.
 */
export function formatAdvisorPlanMarkdown(plan) {
  const ctx = plan.context_profile || {};
  const lines = [
    `# Design Proposal Matrix — ${plan.session_id}`,
    `Context: \`${ctx.platform || 'any'}\` | Audience: \`${ctx.audience || 'any'}\` | Risk: \`${ctx.risk_profile || 'operational'}\``,
    `Showing **${plan.proposed_count}** of ${plan.total_candidates} surviving candidates (${plan.excluded_count} excluded).`,
    '',
    '| # | Slot | Proposal | Archetype / Pattern | Score | Anchor |',
    '|---|------|----------|---------------------|-------|--------|'
  ];

  for (const p of plan.proposals || []) {
    const pat = p.pattern_key ? `${p.archetype} / \`${p.pattern_key}\`` : p.archetype;
    lines.push(`| ${p.rank} | ${p.tag} | ${p.title} | ${pat} | ${p.priority_score} | \`${p.source_ref}\` |`);
  }

  lines.push('');
  for (const p of plan.proposals || []) {
    lines.push(`### ${p.rank}. ${p.tag} ${p.title} (\`${p.node_id}\`)`);
    if (p.user_goal) lines.push(`- **User Goal:** ${p.user_goal}`);
    lines.push(`- **Current Gap:** ${p.current_gap}`);
    if (p.expected_impact) lines.push(`- **Impact:** ${p.expected_impact}`);
    if (p.trade_off) lines.push(`- **Trade-off:** ${p.trade_off}`);
    if (p.dna_matched_prefer?.length) {
      const m = p.dna_matched_prefer[0];
      lines.push(`- **Cross-App Prior:** \`${m.pattern_key}\` (${m.compatibility}, score=${m.transfer_score})`);
    }
    if (p.dna_matched_avoid?.length) {
      const a = p.dna_matched_avoid[0];
      lines.push(`- **Anti-Preference Warning:** matches \`${a.pattern_key}\` (score=${a.transfer_score})`);
    }
    lines.push(`- **Confirm:** ${p.verification_question}`);
    lines.push('');
  }

  lines.push(`**Reply choices:** \`${(plan.decision_options || ADVISORY_OUTCOMES).join('` | `')}\``);
  return lines.join('\n');
}

/**
 * Computes comparative Hit Rate and Bloat Rate between Baseline and DNA-Guided proposal sets.
 */
export function evaluateReplayExperiment({
  baselineProposals = [],
  dnaProposals = [],
  groundTruthPatterns = [],
  bloatPatterns = []
} = {}) {
  const truthSet = new Set(groundTruthPatterns.map((s) => String(s).toLowerCase()));
  const bloatSet = new Set(bloatPatterns.map((s) => String(s).toLowerCase()));

  function scoreRun(proposals) {
    const keys = proposals.map((p) => String(p.pattern_key || p.title || '').toLowerCase());
    const hits = truthSet.size > 0
      ? [...truthSet].filter((t) => keys.includes(t)).length / truthSet.size
      : 0;
    const bloat = keys.length > 0
      ? keys.filter((k) => bloatSet.has(k)).length / keys.length
      : 0;
    return {
      count: proposals.length,
      hit_rate: Number(hits.toFixed(4)),
      bloat_rate: Number(bloat.toFixed(4)),
      patterns: keys
    };
  }

  const baseline = scoreRun(baselineProposals);
  const dna_guided = scoreRun(dnaProposals);

  return {
    baseline,
    dna_guided,
    delta: {
      hit_rate_delta: Number((dna_guided.hit_rate - baseline.hit_rate).toFixed(4)),
      bloat_rate_delta: Number((dna_guided.bloat_rate - baseline.bloat_rate).toFixed(4))
    }
  };
}

/**
 * Z-Runtime Unified Cognitive Orchestrator
 * Bridges CognitiveRouter + ServiceRegistry + EventBus into real single-call
 * multi-plugin pre-flight execution with strict token budget clamping and
 * graceful degradation when individual plugins are absent.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EventBus } from './event-bus.mjs';
import { CognitiveRouter, TokenBudgeter, INTENT_CATEGORIES } from './cognitive-router.mjs';
import { defaultServiceRegistry, autoBootstrapCoreServices } from './service-registry.mjs';
import { describeAcceptance } from './harness-acceptance.mjs';
import { openProposals } from './harness-proposals.mjs';
import { loadCapability } from './capability-loader.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Resolve a plugin module through the manifest capability contract (with optional path override). */
async function loadViaCapability(capabilityId, module) {
  try {
    return await loadCapability(capabilityId, { from: import.meta.url, module });
  } catch {
    return null;
  }
}

/**
 * Execute deterministic routing + live read-only pre-flight orchestration across active plugins.
 */
export async function orchestrateTask(prompt, options = {}) {
  const t0 = performance.now();
  const cwd = options.cwd || process.cwd();
  const targetFile = options.targetFile || options.file || null;
  const targetSymbol = options.targetSymbol || options.symbol || null;
  const eventBus = options.eventBus || new EventBus();
  const serviceRegistry = options.serviceRegistry || defaultServiceRegistry;

  try {
    await autoBootstrapCoreServices(serviceRegistry);
  } catch {}

  const router = options.router || new CognitiveRouter({
    eventBus,
    serviceRegistry,
    defaultBudget: options.budget || 10000
  });

  eventBus.emit('orchestrator:started', { prompt, cwd, targetFile, targetSymbol });

  const routed = router.route(prompt, { cwd, targetFile, targetSymbol });
  const { intent, plan, batches } = routed;
  const budgeter = new TokenBudgeter(options.budget || router.defaultBudget || 10000, {
    prompt,
    category: intent.category
  });
  const budgets = budgeter.getBudgets(intent.category);

  const execution = {
    rules: [],
    brainGotchas: [],
    wikiHint: null,
    preflight: null,
    blastRadius: null,
    uiSpec: null,
    helpers: [],
    skills: null,
    probeHints: null,
    acceptance: null,
    advisor: null
  };

  // 1. z-mind: resolve relevant engineering invariants for intent + domain tags
  try {
    const mindMod = await loadViaCapability('capability:cognitive-invariants');
    if (mindMod && typeof mindMod.queryRules === 'function') {
      const topics = [intent.category, ...(intent.domainTags || [])];
      const seen = new Set();
      for (const topic of topics) {
        const matched = mindMod.queryRules(topic) || [];
        for (const r of matched) {
          if (!seen.has(r.code) && execution.rules.length < 5) {
            seen.add(r.code);
            execution.rules.push({ code: r.code, title: r.title, summary: r.summary });
          }
        }
      }
      if (execution.rules.length === 0) {
        const core = (mindMod.queryRules('invariants') || []).slice(0, 3);
        execution.rules.push(...core.map((r) => ({ code: r.code, title: r.title, summary: r.summary })));
      }
    }
  } catch {}

  // 2. z-brain: fetch relevant gotchas and optional pre-flight brief for targetFile
  try {
    const searchMod = await loadViaCapability('capability:knowledge-engine');
    if (searchMod && typeof searchMod.searchKnowledge === 'function') {
      const atoms = searchMod.searchKnowledge({ query: prompt, limit: 3 }) || [];
      execution.brainGotchas = atoms.map((a) => ({
        id: a.id,
        question: a.question,
        fix: a.gotcha_fix || a.answer,
        trust: a.trust_level
      }));
    }
    if (targetFile) {
      const preflightMod = await loadViaCapability('capability:preflight');
      if (preflightMod && typeof preflightMod.buildPreflightBrief === 'function') {
        execution.preflight = await preflightMod.buildPreflightBrief({
          file: targetFile,
          cwd,
          budget: Math.min(400, Math.max(120, Math.floor(budgets.memory / 3)))
        });
      }
    }
    const dbMod = await loadViaCapability('capability:file-observer', 'scripts/lib/db.mjs');
    const wsMod = await loadViaCapability('capability:file-observer', 'scripts/lib/workspace.mjs');
    if (dbMod?.getDb && dbMod?.getWikiStats && wsMod?.resolveWorkspace) {
      const db = dbMod.getDb();
      const ws = wsMod.resolveWorkspace(cwd);
      const wStats = dbMod.getWikiStats(db, ws);
      if (wStats && wStats.total > 0) {
        let matchedSlug = null;
        if (targetFile && dbMod.listWikiPages) {
          const normTarget = targetFile.replace(/\\/g, '/').replace(/^\.\//, '');
          const pages = dbMod.listWikiPages(db, { workspace: ws, kind: 'module' });
          const hit = pages.find((p) => (p.source_files || []).some((f) => f === normTarget || normTarget.endsWith(`/${f}`)));
          if (hit) matchedSlug = { slug: hit.slug, stale: hit.stale, summary: hit.summary_l0 };
        }
        execution.wikiHint = {
          modules: wStats.modules,
          stale: wStats.stale,
          matched: matchedSlug,
        };
      }
    }
  } catch {}

  // 3. z-token: symbol blast radius if targetSymbol is specified
  if (targetSymbol) {
    try {
      const tokenMod = await loadViaCapability('capability:code-outline');
      if (tokenMod && typeof tokenMod.getBlastRadius === 'function') {
        const br = tokenMod.getBlastRadius(cwd, targetSymbol);
        if (br && !br.error) {
          execution.blastRadius = {
            symbol: targetSymbol,
            totalDegree: br.totalDegree,
            isGodNode: Boolean(br.isGodNode),
            riskScore: br.riskScore ?? 0,
            impactedFiles: (br.impactedFiles || []).slice(0, 6)
          };
        }
      }
    } catch {}
  }

  // 4. Intent-specific enrichment (UI -> z-craft micro-spec; Feature/Refactor -> z-gate helpers)
  if (intent.category === INTENT_CATEGORIES.UI) {
    try {
      const specMod = await loadViaCapability('capability:ui-craftsmanship', 'scripts/lib/spec-generator.mjs');
      if (specMod && typeof specMod.generateMicroSpec === 'function') {
        const spec = specMod.generateMicroSpec(prompt, { cwd, format: 'json' });
        execution.uiSpec = {
          domain: spec.domain,
          states: Object.keys(spec.stateMatrix || {}),
          checklist: (spec.antiSlopChecklist || []).slice(0, 4)
        };
      }
    } catch {}
  } else if (intent.category === INTENT_CATEGORIES.FEATURE || intent.category === INTENT_CATEGORIES.REFACTOR) {
    try {
      const gateMod = await loadViaCapability('capability:helper-discovery');
      if (gateMod && typeof gateMod.findHelpers === 'function') {
        const helpers = gateMod.findHelpers({ query: prompt, directory: cwd, maxMatches: 3 }) || [];
        execution.helpers = helpers.map((h) => ({ method: h.method, class: h.class, file: h.file }));
      }
    } catch {}
  }

  // 5. z-probe: lightweight risk & behavioral coverage pre-check for code-changing tasks
  if (
    targetFile &&
    (intent.category === INTENT_CATEGORIES.BUGFIX ||
      intent.category === INTENT_CATEGORIES.REFACTOR ||
      intent.category === INTENT_CATEGORIES.FEATURE)
  ) {
    try {
      const probeMod = await loadViaCapability('capability:risk-exploration', 'scripts/lib/surface-scanner.mjs');
      if (probeMod && typeof probeMod.scanSurface === 'function') {
        const scan = await probeMod.scanSurface({ cwd, files: [targetFile], prompt });
        const cov = scan.coverage?.[targetFile.replace(/\\/g, '/')] || Object.values(scan.coverage || {})[0] || null;
        execution.probeHints = {
          structuralFindingsCount: (scan.structural_findings || []).length,
          topFindings: (scan.structural_findings || []).slice(0, 2).map((f) => `${f.pattern_id} (${f.source_ref})`),
          coverageStatus: cov?.status || 'UNCOVERED',
          deadMocks: cov?.suspicious_dead_mocks || []
        };
      }
    } catch {}
  }

  // 6. z-harness: which command proves the task is done (only for intents that change code)
  if (
    [INTENT_CATEGORIES.BUGFIX, INTENT_CATEGORIES.REFACTOR, INTENT_CATEGORIES.FEATURE, INTENT_CATEGORIES.UI].includes(
      intent.category
    )
  ) {
    try {
      let cfg = {};
      try {
        cfg = JSON.parse(fs.readFileSync(path.join(cwd, '.zero-token.json'), 'utf8'));
      } catch {}
      execution.acceptance = describeAcceptance(cwd, cfg);
    } catch {}
  }

  // 7. z-probe advisor: point at advisor mode only when it has something to say (learned DNA or open proposals)
  if ([INTENT_CATEGORIES.UI, INTENT_CATEGORIES.FEATURE].includes(intent.category)) {
    try {
      const advisor = { dna: null, openProposals: [] };
      try {
        advisor.openProposals = openProposals(cwd).slice(0, 5);
      } catch {}
      const dnaPath = options.dnaPath || process.env.ZPROBE_DNA_PATH || path.join(os.homedir(), '.z-plugin', 'z-probe-design-dna.sqlite');
      if (fs.existsSync(dnaPath)) {
        const dnaMod = await loadViaCapability('capability:risk-exploration', 'scripts/lib/design-dna.mjs');
        if (dnaMod?.openDesignDnaStore) {
          const store = dnaMod.openDesignDnaStore(dnaPath);
          try {
            const s = store.getStats();
            if (s.active_prefer_count + s.active_avoid_count > 0) {
              advisor.dna = {
                prefer: s.active_prefer_count,
                avoid: s.active_avoid_count,
                topPrefer: (s.top_prefer || []).slice(0, 2).map((a) => a.pattern_key),
                topAvoid: (s.top_avoid || []).slice(0, 2).map((a) => a.pattern_key)
              };
            }
          } finally {
            store.close();
          }
        }
      }
      if (advisor.dna || advisor.openProposals.length > 0) execution.advisor = advisor;
    } catch {}
  }

  const briefLines = [
    `# AEOS Cognitive Route Brief`,
    `- **Intent**: \`${intent.category}\` (confidence: ${Math.round(intent.confidence * 100)}%, destructive: ${intent.destructive})`,
    `- **Domains**: ${intent.domainTags.length > 0 ? intent.domainTags.join(', ') : 'general'}`,
    `- **Token Budget**: ${budgets.total.toLocaleString()} total (rules ${budgets.rules}, memory ${budgets.memory}, symbols ${budgets.symbols})`,
    `- **DAG Pipeline**: ${batches.map((b, i) => `L${i}[${b.map((s) => `${s.pluginId}:${s.action}`).join(', ')}]`).join(' -> ')}`
  ];

  if (execution.rules.length > 0) {
    briefLines.push('', '## Active Invariants (z-mind)');
    for (const r of execution.rules) {
      briefLines.push(`- **${r.code}** (${r.title}): ${String(r.summary || '').slice(0, 140)}`);
    }
  }

  if (execution.brainGotchas.length > 0) {
    briefLines.push('', '## Past Gotchas (z-brain)');
    for (const g of execution.brainGotchas) {
      briefLines.push(`- **[#${g.id}]** ${g.question} -> ${String(g.fix || '').slice(0, 140)}`);
    }
  }

  if (execution.wikiHint) {
    const wh = execution.wikiHint;
    briefLines.push('', '## Repo Wiki (z-brain)');
    briefLines.push(`- Indexed: ${wh.modules} modules (${wh.stale} stale) — call \`zbrain_wiki(action:"map")\``);
    if (wh.matched) {
      briefLines.push(`- Target module \`${wh.matched.slug}\`${wh.matched.stale ? ' [STALE]' : ''}: ${String(wh.matched.summary || '').slice(0, 120)}`);
    }
  }

  if (execution.blastRadius) {
    const b = execution.blastRadius;
    briefLines.push('', `## Blast Radius (z-token): \`${b.symbol}\``);
    briefLines.push(`- Degree: ${b.totalDegree} | God Node: ${b.isGodNode ? 'YES' : 'NO'} | Risk: ${b.riskScore}/100`);
    if (b.impactedFiles.length > 0) {
      briefLines.push(`- Impacted files: ${b.impactedFiles.join(', ')}`);
    }
  }

  if (execution.uiSpec) {
    briefLines.push('', `## UI Micro-Contract (z-craft: ${execution.uiSpec.domain})`);
    briefLines.push(`- Required states: ${execution.uiSpec.states.join(', ')}`);
    for (const item of execution.uiSpec.checklist) briefLines.push(`- ${item}`);
  }

  if (execution.acceptance) {
    const a = execution.acceptance;
    if (a.configured.length > 0) {
      briefLines.push('', '## Acceptance (z-harness)');
      briefLines.push(`- Done only when this passes: ${a.configured.map((c) => `\`${c.cmd}\``).join(', ')}`);
    } else if (a.suggestions.length > 0) {
      briefLines.push('', '## Acceptance (z-harness)');
      briefLines.push(`- Not configured. Suggested: \`${a.suggestions[0].cmd}\` (${a.suggestions[0].source}).`);
      briefLines.push(`- Pin it with \`z-plugin harness accept "${a.suggestions[0].cmd}"\` so the stop gate can prove completion.`);
    }
  }

  if (execution.advisor) {
    const a = execution.advisor;
    briefLines.push('', '## Design Advisor (z-probe)');
    if (a.dna) {
      const keys = [...a.dna.topPrefer.map((k) => `+${k}`), ...a.dna.topAvoid.map((k) => `-${k}`)].join(', ');
      briefLines.push(`- Design DNA: ${a.dna.prefer} preferred / ${a.dna.avoid} avoided patterns learned${keys ? ` (${keys})` : ''}.`);
      briefLines.push('- Run `zprobe_surface` with `mode: "advisor"` to get proposals tailored to them (opt-in; not run automatically).');
    }
    for (const p of a.openProposals) {
      briefLines.push(`- Accepted, not delivered: ${p.title}${p.anchor ? ` (\`${p.anchor}\`)` : ''}${p.verify ? ` - verify: \`${p.verify}\`` : ''}`);
    }
  }

  if (execution.helpers.length > 0) {
    briefLines.push('', '## Reusable Helpers (z-gate / R_REUSE)');
    for (const h of execution.helpers) {
      briefLines.push(`- \`${h.class}.${h.method}()\` in \`${h.file}\``);
    }
  }

  // Optional z-skill deterministic selection (capped L1 cards)
  try {
    const skillMod = await loadViaCapability('capability:skill-router');
    if (skillMod && typeof skillMod.selectSkills === 'function') {
      const sel = skillMod.selectSkills({
        prompt,
        role: intent.category,
        allowedFiles: targetFile ? [targetFile] : [],
        repoPath: cwd,
        maxSkills: 3,
        maxTokens: Math.min(550, Math.max(220, Math.floor(budgets.rules * 0.75))),
      });
      if (sel?.selected?.length > 0 && sel.briefMarkdown) {
        execution.skills = sel;
        briefLines.push('', '## Selected Skills (z-skill)');
        briefLines.push(sel.briefMarkdown);
      }
    }
  } catch {}

  if (
    execution.probeHints &&
    (execution.probeHints.structuralFindingsCount > 0 ||
      execution.probeHints.coverageStatus === 'UNCOVERED' ||
      execution.probeHints.coverageStatus === 'HAPPY_PATH_ONLY' ||
      execution.probeHints.deadMocks.length > 0)
  ) {
    const ph = execution.probeHints;
    briefLines.push('', '## Risk & Test Gaps (z-probe)');
    briefLines.push(`- Coverage: \`${ph.coverageStatus}\` | Structural findings: ${ph.structuralFindingsCount} | Dead mocks: ${ph.deadMocks.length}`);
    for (const item of ph.topFindings) briefLines.push(`- ${item}`);
    briefLines.push('- Run `zprobe_surface` -> `zprobe_testplan` before implementing tests.');
  }

  const rawBrief = briefLines.join('\n');
  const clamped = budgeter.clampPayload(rawBrief, 'memory');
  const durationMs = Math.round((performance.now() - t0) * 100) / 100;

  const result = {
    intent,
    budgets,
    plan,
    batches,
    execution,
    briefMarkdown: clamped.text,
    clamped: clamped.clamped,
    durationMs
  };

  eventBus.emit('orchestrator:completed', {
    category: intent.category,
    durationMs,
    gotchasCount: execution.brainGotchas.length,
    rulesCount: execution.rules.length
  });

  return result;
}

#!/usr/bin/env node
/**
 * Z-Probe MCP Server (Model Context Protocol)
 * Zero-dependency stdio JSON-RPC 2.0 server for adversarial risk exploration
 * and falsification-first test matrix generation.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProbeEngine } from './lib/probe-engine.mjs';
import { startMcpServer } from './lib/mcp-stdio.mjs';
import { loadRuntimeModule } from './lib/capability-loader.mjs';
import { SUPPORTED_FRAMEWORKS } from './lib/framework-detector.mjs';
import { ADVISORY_AXES, ADVISOR_PERSPECTIVES, ADVISORY_OUTCOMES } from './lib/advisor-engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let pluginMeta = { name: 'z-probe', version: '1.12.0' };
try {
  const metaPath = path.resolve(__dirname, '..', 'plugin.json');
  if (fs.existsSync(metaPath)) {
    pluginMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  }
} catch {}

const TOOLS = [
  {
    name: 'zprobe_surface',
    description: 'Scan target files or git diff across 7 Zwicky risk axes to extract line-anchored FACTs, detect test framework & coverage gaps, synthesize compound failure pairs, and start a probe session (or pass quick: true for a single-call top-5 risk report with no session).',
    inputSchema: {
      type: 'object',
      properties: {
        files: { type: 'array', items: { type: 'string' }, description: 'Target file paths relative to workspace or absolute' },
        diff: { type: 'string', description: 'Optional unified diff text to scan instead of reading full files' },
        use_git_diff: { type: 'boolean', description: 'If true, reads staged/unstaged git diff automatically' },
        prompt: { type: 'string', description: 'Optional task/change description for gotcha lookup' },
        title: { type: 'string', description: 'Optional session title' },
        framework: { type: 'string', enum: [...SUPPORTED_FRAMEWORKS], description: 'Override detected test framework' },
        deep: { type: 'boolean', description: 'Run opt-in native compiler/analyzer and native AST checks (Roslyn/SARIF, tsc, ruff, Python AST, go vet)' },
        quick: { type: 'boolean', description: 'Single-call mode: return top 5 ranked risks with FailureTrigger, ExpectedRedSignal, and verification route without opening a SQLite session' },
        perspectives: { type: 'boolean', description: 'Return structured multi-perspective investigator briefs (ATTACKER, CHAOS_CONCURRENCY, DOMAIN_AUDITOR) and SKEPTIC protocol' },
        mode: { type: 'string', enum: ['risk', 'advisor'], description: 'Exploration mode: risk (default failure-surface probe) or advisor (opt-in user-simulation & cross-app Design DNA)' },
        context: {
          type: 'object',
          description: 'Optional explicit context overrides for advisor mode',
          properties: {
            platform: { type: 'string' },
            audience: { type: 'string' },
            risk_profile: { type: 'string' }
          }
        },
        brief_detail: { type: 'string', enum: ['compact', 'full'], description: 'Advisor mode: compact (default) omits data already present at the top level of the response; full repeats it inside advisor_briefs.' },
        ui_snapshot: {
          type: 'object',
          description: 'Optional runtime UI observation summary from z-vision or zcraft_lint_ui for advisor mode'
        },
        cwd: { type: 'string', description: 'Workspace directory (defaults to Z_PLUGIN_WORKSPACE or process.cwd())' }
      }
    }
  },
  {
    name: 'zprobe_branch',
    description: 'Add risk hypotheses (single or compound CONJUNCTION_OF) to the session PDAG with 6-class epistemic enforcement (blocks LLM FACT promotion), trigram dedup, and Catastrophic Severity Floor.',
    inputSchema: {
      type: 'object',
      properties: {
        session_id: { type: 'string', description: 'Probe session ID returned by zprobe_surface' },
        hypotheses: {
          type: 'array',
          description: 'Candidate failure hypotheses',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              parent_ids: { type: 'array', items: { type: 'string' } },
              title: { type: 'string' },
              mechanism: { type: 'string' },
              axis_category: {
                type: 'string',
                enum: [
                  'CONCURRENCY_LOCK',
                  'DATA_BOUNDARY_PRECISION',
                  'DB_TRANSACTION_CONSISTENCY',
                  'EXTERNAL_IO_RETRY',
                  'AUTH_SECURITY_INJECTION',
                  'STATE_LIFECYCLE_RESOURCE',
                  'UI_INTERACTION_EDGE',
                  ...ADVISORY_AXES
                ]
              },
              epistemic_class: { type: 'string', enum: ['FACT', 'ASSUMPTION', 'HYPOTHESIS', 'INFERENCE', 'SIMULATION', 'UNKNOWN'] },
              producer_type: { type: 'string', enum: ['STATIC_SCANNER', 'EXTERNAL_TOOL', 'HUMAN_VERIFIED', 'LLM_OPERATOR'] },
              source_ref: { type: 'string' },
              assumptions: { type: 'array', items: { type: 'string' } },
              variables: { type: 'object' },
              perspective: { type: 'string', enum: ['ATTACKER', 'CHAOS_CONCURRENCY', 'DOMAIN_AUDITOR', 'SKEPTIC', ...ADVISOR_PERSPECTIVES] },
              archetype: { type: 'string' },
              pattern_key: { type: 'string' },
              trade_off: { type: 'string' },
              is_wildcard: { type: 'boolean' },
              transferred_from_atom_id: { type: 'string' },
              failure_chain: {
                type: 'object',
                properties: {
                  t0_trigger: { type: 'string' },
                  t1_fault_state: { type: 'string' },
                  t2_cascading_impact: { type: 'string' }
                }
              },
              falsification_criterion: { type: 'string' },
              severity: { type: 'number', minimum: 0, maximum: 1 }
            },
            required: ['title', 'mechanism', 'axis_category']
          }
        }
      },
      required: ['session_id', 'hypotheses']
    }
  },
  {
    name: 'zprobe_challenge',
    description: 'Anti-sycophancy gate: prepare stripped blind envelopes for Skeptic review or record adversarial falsification verdicts (SUPPORTED, CONTESTED, FALSIFIED) and CONTRADICTS edges.',
    inputSchema: {
      type: 'object',
      properties: {
        session_id: { type: 'string', description: 'Probe session ID' },
        action: { type: 'string', enum: ['prepare', 'verdict'], description: 'prepare emits blind envelopes; verdict records skeptic outcomes' },
        node_ids: { type: 'array', items: { type: 'string' }, description: 'Optional subset of node IDs to prepare' },
        embed_envelopes: { type: 'boolean', description: 'Optional: inline full blind_envelopes JSON inside skeptic_dispatch_prompt (default false to avoid duplicate payload)' },
        verdicts: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              node_id: { type: 'string' },
              verdict: { type: 'string', enum: ['SUPPORTED', 'CONTESTED', 'FALSIFIED'] },
              broken_link: { type: 'string', enum: ['t0_trigger', 't1_fault_state', 't2_cascading_impact', 'unstated_assumption'] },
              hidden_assumption: { type: 'string' },
              counterexample: { type: 'string' },
              skeptic_notes: { type: 'string' },
              evidence_ref: { type: 'string' },
              contradicts_node_id: { type: 'string' }
            },
            required: ['node_id', 'verdict']
          }
        }
      },
      required: ['session_id', 'action']
    }
  },
  {
    name: 'zprobe_testplan',
    description: 'Compile surviving non-falsified risks into a prioritized falsification-first test matrix (FailureTrigger + ExpectedRedSignal + framework skeleton), or proposal matrix in advisor mode.',
    inputSchema: {
      type: 'object',
      properties: {
        session_id: { type: 'string', description: 'Probe session ID' },
        framework: { type: 'string', enum: [...SUPPORTED_FRAMEWORKS] },
        format: { type: 'string', enum: ['json', 'markdown'], description: 'Output format (default: json)' },
        max_proposals: { type: 'number', description: 'Optional max proposals cap for advisor mode (default: 5)' }
      },
      required: ['session_id']
    }
  },
  {
    name: 'zprobe_record',
    description: 'Record real test execution outcome (CAUGHT_BUG, PASSED, FALSE_POSITIVE) or advisor decision outcome (ACCEPTED, ACCEPTED_MODIFIED, DEFERRED, REJECTED_CONTEXT, REJECTED_BLOAT) to calibrate weights and Design DNA.',
    inputSchema: {
      type: 'object',
      properties: {
        session_id: { type: 'string', description: 'Probe session ID' },
        node_id: { type: 'string', description: 'Evaluated risk or proposal node ID' },
        outcome: { type: 'string', enum: ['CAUGHT_BUG', 'PASSED', 'FALSE_POSITIVE', ...ADVISORY_OUTCOMES] },
        archetype: { type: 'string' },
        pattern_key: { type: 'string' },
        user_delta: { type: 'string' },
        modified_pattern_key: { type: 'string' },
        explicit_rule: { type: 'boolean' },
        verify: { type: 'string', description: 'Advisor ACCEPTED/ACCEPTED_MODIFIED only: command that proves the proposal was delivered (e.g. "node test/form-test.mjs"). The harness Stop gate then requires it to pass after the anchor file is edited.' },
        notes: { type: 'string' }
      },
      required: ['session_id', 'node_id', 'outcome']
    }
  }
];

const workspaceRoot = process.env.Z_PLUGIN_WORKSPACE || process.cwd();
const engine = createProbeEngine({ cwd: workspaceRoot });

/**
 * Hands an advisor decision to the z-runtime harness so an accepted proposal becomes a tracked deliverable
 * (anchor file + optional verify command). Optional: a missing runtime never breaks recording.
 */
async function trackProposal(p) {
  try {
    const mod = await loadRuntimeModule('harness-proposals.mjs', { from: import.meta.url });
    if (!mod?.registerProposal) return { registered: false, reason: 'harness_runtime_unavailable' };
    const res = mod.registerProposal(p.workspace || workspaceRoot, {
      nodeId: p.node_id,
      sessionId: p.session_id,
      title: p.title,
      sourceRef: p.source_ref,
      archetype: p.archetype,
      patternKey: p.pattern_key,
      outcome: p.outcome,
      verify: p.verify
    });
    return res.registered
      ? { registered: true, status: res.status, anchor: res.proposal.anchor, verify: res.proposal.verify || null }
      : res;
  } catch (err) {
    return { registered: false, reason: String(err?.message || err).slice(0, 120) };
  }
}

async function handleToolCall(name, args) {
  switch (name) {
    case 'zprobe_surface':
      return await engine.surface(args || {});
    case 'zprobe_branch':
      return engine.branch(args || {});
    case 'zprobe_challenge':
      return engine.challenge(args || {});
    case 'zprobe_testplan':
      return engine.testplan(args || {});
    case 'zprobe_record': {
      const result = engine.record(args || {});
      if (result.proposal) result.harness = await trackProposal(result.proposal);
      return result;
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

startMcpServer({
  name: pluginMeta.name || 'z-probe',
  version: pluginMeta.version,
  tools: TOOLS,
  callTool: handleToolCall,
  formatResult: (payload, _name, args) => ({
    content: [{
      type: 'text',
      text: typeof payload?.markdown === 'string' && args.format === 'markdown'
        ? payload.markdown
        : JSON.stringify(payload, null, 2)
    }]
  }),
  errorPrefix: 'z-probe error: ',
  onShutdown: () => engine.close()
});

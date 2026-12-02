#!/usr/bin/env node
/**
 * Z-Probe MCP Server (Model Context Protocol)
 * Zero-dependency stdio JSON-RPC 2.0 server for adversarial risk exploration
 * and falsification-first test matrix generation.
 */

import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProbeEngine } from './lib/probe-engine.mjs';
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
    description: 'Scan target files or git diff across 7 Zwicky risk axes to extract line-anchored FACTs, detect test framework & coverage gaps, synthesize compound failure pairs, and start a probe session.',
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
        notes: { type: 'string' }
      },
      required: ['session_id', 'node_id', 'outcome']
    }
  }
];

const workspaceRoot = process.env.Z_PLUGIN_WORKSPACE || process.cwd();
const engine = createProbeEngine({ cwd: workspaceRoot });

function send(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function sendResult(id, result) {
  send({ jsonrpc: '2.0', id, result });
}

function sendError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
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
    case 'zprobe_record':
      return engine.record(args || {});
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }

  const { id, method, params } = req;

  if (method === 'notifications/initialized') {
    return;
  }

  if (method === 'initialize') {
    return sendResult(id, {
      protocolVersion: params?.protocolVersion || '2024-11-05',
      capabilities: { tools: {} },
      serverInfo: { name: pluginMeta.name || 'z-probe', version: pluginMeta.version || '1.12.0' }
    });
  }

  if (method === 'ping') {
    return sendResult(id, {});
  }

  if (method === 'tools/list') {
    return sendResult(id, { tools: TOOLS });
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    const args = params?.arguments || {};
    try {
      const payload = await handleToolCall(toolName, args);
      const text = typeof payload?.markdown === 'string' && args.format === 'markdown'
        ? payload.markdown
        : JSON.stringify(payload, null, 2);
      return sendResult(id, { content: [{ type: 'text', text }] });
    } catch (err) {
      return sendResult(id, {
        isError: true,
        content: [{ type: 'text', text: `z-probe error: ${err?.message || String(err)}` }]
      });
    }
  }

  if (id !== undefined) {
    sendError(id, -32601, `Method not found: ${method}`);
  }
});

function shutdown() {
  engine.close();
  process.exit(0);
}

rl.on('close', () => engine.close());
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

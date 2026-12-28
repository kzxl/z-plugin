#!/usr/bin/env node
/**
 * Z-Skill MCP Server (JSON-RPC 2.0 over stdio)
 * Exposes zskill_select, zskill_list, zskill_view, zskill_validate,
 * zskill_record_outcome, zskill_stats, zskill_distill.
 */
import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getSkillYieldStats,
  loadSkillCatalog,
  recordSkillOutcome,
  selectSkills,
  validateSkillCatalog,
} from './lib/skill-router.mjs';
import { distillSkillToLibrary, findDistillCandidates } from './lib/skill-distiller.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let pluginMeta = { name: 'z-skill', version: '1.23.0' };
try {
  const metaPath = path.resolve(__dirname, '..', 'plugin.json');
  if (fs.existsSync(metaPath)) pluginMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
} catch {
  // default meta
}

const TOOLS = [
  {
    name: 'zskill_select',
    description: 'Select 1-3 complementary non-overlapping tactical skills (stack + concern + workflow) with L1 token-budget clamping and yield feedback (<10ms deterministic routing).',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Task description or user prompt' },
        title: { type: 'string', description: 'Optional short task title' },
        role: { type: 'string', description: 'Agent role (e.g. backend, frontend, bugfix, review, architecture, test)' },
        allowedFiles: { type: 'array', items: { type: 'string' }, description: 'Target file paths for extension matching' },
        repoPath: { type: 'string', description: 'Optional repo root for stack fingerprinting and .z-skills/ discovery' },
        maxSkills: { type: 'integer', description: 'Max skills to return (default 3 when budget >= 450, else 2, range 1..5)' },
        maxTokens: { type: 'integer', description: 'Token cap for combined L1 briefMarkdown (default 550)' },
        explicitSkills: { type: 'array', items: { type: 'string' }, description: 'Optional explicit skill IDs to load directly' },
      },
    },
  },
  {
    name: 'zskill_list',
    description: 'List and filter available skills in the unified catalog (curated portable library + plugin + repo-local skills).',
    inputSchema: {
      type: 'object',
      properties: {
        domain: { type: 'string' },
        facet: { type: 'string', enum: ['stack', 'concern', 'workflow'] },
        role: { type: 'string' },
        extension: { type: 'string' },
        query: { type: 'string' },
        repoPath: { type: 'string' },
        limit: { type: 'integer' },
      },
    },
  },
  {
    name: 'zskill_view',
    description: 'Inspect full L2 markdown body and metadata of a skill by ID.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        repoPath: { type: 'string' },
      },
      required: ['id'],
    },
  },
  {
    name: 'zskill_validate',
    description: 'Validate catalog integrity, Portability Lint (zero internal context leaks), L1 card token caps, duplicate IDs, and graph symmetry.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: { type: 'string' },
      },
    },
  },
  {
    name: 'zskill_record_outcome',
    description: 'Record pass/fail outcome with asymmetric co-equipped attribution (1/sqrt(k) pass, 1/k fail) for the Skill Yield Feedback Loop.',
    inputSchema: {
      type: 'object',
      properties: {
        skillIds: { type: 'array', items: { type: 'string' } },
        passed: { type: 'boolean' },
        jobId: { type: 'string' },
        repoPath: { type: 'string' },
        role: { type: 'string' },
        allowedFiles: { type: 'array', items: { type: 'string' } },
        verifyExitCode: { type: 'integer' },
        tokensUsed: { type: 'integer' },
        errorKind: { type: 'string', description: 'Optional infra error kind (quota/auth/timeout/network) to skip blaming skills' },
      },
      required: ['skillIds', 'passed'],
    },
  },
  {
    name: 'zskill_stats',
    description: 'Return catalog domain/facet breakdown plus Skill Yield telemetry (top performers, needsTuning, toxicPairs).',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: { type: 'string' },
        minRuns: { type: 'integer' },
      },
    },
  },
  {
    name: 'zskill_distill',
    description: 'Discover recurring gotcha clusters or synthesize a sanitized SKILL.md into repo-local .z-skills/ (dry_run defaults to true).',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['candidates', 'synthesize'] },
        project: { type: 'string' },
        minClusterSize: { type: 'integer' },
        limit: { type: 'integer' },
        id: { type: 'string' },
        name: { type: 'string' },
        domain: { type: 'string' },
        facet: { type: 'string', enum: ['stack', 'concern', 'workflow'] },
        roles: { type: 'array', items: { type: 'string' } },
        extensions: { type: 'array', items: { type: 'string' } },
        keywords: { type: 'array', items: { type: 'string' } },
        lessons: { type: 'array', items: { type: 'object' } },
        sourceAtomIds: { type: 'array', items: { type: 'integer' } },
        repoPath: { type: 'string' },
        dry_run: { type: 'boolean' },
      },
      required: ['action'],
    },
  },
];

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function handleToolCall(name, args = {}) {
  if (name === 'zskill_select') {
    return selectSkills(args);
  }
  if (name === 'zskill_list') {
    const catalog = loadSkillCatalog({ repoPath: args.repoPath || '' });
    const domain = String(args.domain || '').toLowerCase().trim();
    const facet = String(args.facet || '').toLowerCase().trim();
    const role = String(args.role || '').toLowerCase().trim();
    const ext = String(args.extension || '').toLowerCase().trim();
    const query = String(args.query || '').toLowerCase().trim();
    const limit = Math.max(1, Math.min(Number(args.limit) || 100, 200));

    const items = catalog.skills
      .filter((s) => {
        if (domain && s.domain !== domain) return false;
        if (facet && s.facet !== facet) return false;
        if (role && !s.roles.includes(role)) return false;
        if (ext && !s.extensions.includes(ext)) return false;
        if (query && !`${s.id} ${s.name} ${s.description} ${s.keywords.join(' ')}`.toLowerCase().includes(query)) return false;
        return true;
      })
      .slice(0, limit)
      .map((s) => ({
        id: s.id,
        name: s.name,
        domain: s.domain,
        facet: s.facet,
        source: s.source,
        roles: s.roles,
        extensions: s.extensions,
        cardTokens: s.cardTokens,
        description: s.description,
      }));
    return { total: items.length, skills: items };
  }
  if (name === 'zskill_view') {
    const catalog = loadSkillCatalog({ repoPath: args.repoPath || '' });
    const id = String(args.id || '').toLowerCase().trim();
    const skill = catalog.byId.get(id);
    if (!skill) throw new Error(`Skill '${id}' not found.`);
    const { keywordMatchers: _km, ...publicSkill } = skill;
    return publicSkill;
  }
  if (name === 'zskill_validate') {
    const catalog = loadSkillCatalog({ repoPath: args.repoPath || '', forceReload: true });
    return validateSkillCatalog(catalog);
  }
  if (name === 'zskill_record_outcome') {
    return recordSkillOutcome(args);
  }
  if (name === 'zskill_stats') {
    const catalog = loadSkillCatalog({ repoPath: args.repoPath || '' });
    const validation = validateSkillCatalog(catalog);
    const yieldStats = getSkillYieldStats({ minRuns: Number(args.minRuns) || 0 });
    return {
      catalog: validation,
      yield: {
        totalOutcomes: yieldStats.totalOutcomes,
        topPerformers: yieldStats.topPerformers,
        needsTuning: yieldStats.needsTuning,
        toxicPairs: yieldStats.toxicPairs,
        items: yieldStats.items.slice(0, 30),
      },
    };
  }
  if (name === 'zskill_distill') {
    if (args.action === 'candidates') {
      return findDistillCandidates({
        project: args.project || '',
        minClusterSize: args.minClusterSize ?? 3,
        limit: args.limit ?? 10,
      });
    }
    if (args.action === 'synthesize') {
      return distillSkillToLibrary({
        id: args.id,
        name: args.name,
        domain: args.domain || 'architecture',
        facet: args.facet || null,
        roles: args.roles || ['backend', 'bugfix'],
        extensions: args.extensions || [],
        keywords: args.keywords || [],
        lessons: args.lessons || [],
        sourceAtomIds: args.sourceAtomIds || [],
        repoPath: args.repoPath || '',
        dryRun: args.dry_run !== false,
      });
    }
    throw new Error(`Invalid zskill_distill action '${args.action}'. Use 'candidates' or 'synthesize'.`);
  }
  throw new Error(`Unknown tool: ${name}`);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params } = req;
  if (method === 'notifications/initialized') return;

  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: pluginMeta.name || 'z-skill', version: pluginMeta.version || '1.23.0' },
      },
    });
    return;
  }
  if (method === 'tools/list') {
    send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    return;
  }
  if (method === 'tools/call') {
    try {
      const data = handleToolCall(params?.name, params?.arguments || {});
      send({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] },
      });
    } catch (err) {
      send({
        jsonrpc: '2.0',
        id,
        result: { isError: true, content: [{ type: 'text', text: String(err.message || err) }] },
      });
    }
    return;
  }
  if (id !== undefined) {
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
});

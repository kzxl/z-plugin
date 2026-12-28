#!/usr/bin/env node
/**
 * Z-Skill MCP Server (JSON-RPC 2.0 over stdio)
 * Exposes zskill_select, zskill_list, zskill_view, zskill_validate.
 */
import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSkillCatalog, selectSkills, validateSkillCatalog } from './lib/skill-router.mjs';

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
    description: 'Select the best non-conflicting tactical skills for a task with L1 token-budget clamping (<2ms deterministic routing).',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Task description or user prompt' },
        title: { type: 'string', description: 'Optional short task title' },
        role: { type: 'string', description: 'Agent role (e.g. backend, frontend, bugfix, review, architecture, test)' },
        allowedFiles: { type: 'array', items: { type: 'string' }, description: 'Target file paths for extension matching' },
        repoPath: { type: 'string', description: 'Optional repo root for stack fingerprinting and .z-skills/ discovery' },
        maxSkills: { type: 'integer', description: 'Max skills to return (default 2, range 1..5)' },
        maxTokens: { type: 'integer', description: 'Token cap for combined L1 briefMarkdown (default 450)' },
        explicitSkills: { type: 'array', items: { type: 'string' }, description: 'Optional explicit skill IDs to load directly' },
      },
    },
  },
  {
    name: 'zskill_list',
    description: 'List and filter available skills in the unified catalog (curated library + plugin + repo-local skills).',
    inputSchema: {
      type: 'object',
      properties: {
        domain: { type: 'string' },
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
    description: 'Validate catalog integrity, L1 card token caps, duplicate IDs, extensions, and conflict references.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: { type: 'string' },
      },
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
    const role = String(args.role || '').toLowerCase().trim();
    const ext = String(args.extension || '').toLowerCase().trim();
    const query = String(args.query || '').toLowerCase().trim();
    const limit = Math.max(1, Math.min(Number(args.limit) || 100, 200));

    const items = catalog.skills
      .filter((s) => {
        if (domain && s.domain !== domain) return false;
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
    if (!skill) {
      throw new Error(`Skill '${id}' not found.`);
    }
    return skill;
  }
  if (name === 'zskill_validate') {
    const catalog = loadSkillCatalog({ repoPath: args.repoPath || '', forceReload: true });
    return validateSkillCatalog(catalog);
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

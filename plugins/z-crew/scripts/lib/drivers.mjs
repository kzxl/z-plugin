import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateSafeArg } from './process-utils.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function tryParseJson(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

function fallbackPlainLine(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed) return { events: [] };
  return { events: [{ kind: 'stdout', text: trimmed }] };
}

function extractTextBlocks(content) {
  if (typeof content === 'string') return [content];
  if (!Array.isArray(content)) return [];
  const parts = [];
  for (const item of content) {
    if (!item || typeof item !== 'object') continue;
    if (typeof item.text === 'string' && item.text.trim()) {
      parts.push(item.text.trim());
    }
  }
  return parts;
}

function mapClaudePermission(mode) {
  switch (mode) {
    case 'read_only':
      return 'plan';
    case 'auto_edit':
      return 'acceptEdits';
    case 'full':
      return 'bypassPermissions';
    default:
      return 'acceptEdits';
  }
}

function mapCodexSandbox(mode) {
  switch (mode) {
    case 'read_only':
      return 'read-only';
    case 'auto_edit':
      return 'workspace-write';
    case 'full':
      return 'danger-full-access';
    default:
      return 'workspace-write';
  }
}

function mapGeminiApproval(mode) {
  switch (mode) {
    case 'read_only':
      return 'default';
    case 'auto_edit':
      return 'auto_edit';
    case 'full':
      return 'yolo';
    default:
      return 'auto_edit';
  }
}

function parseClaudeLikeLine(line, label) {
  const obj = tryParseJson(line);
  if (!obj) return fallbackPlainLine(line);

  const events = [];
  const sessionId =
    typeof obj.session_id === 'string'
      ? obj.session_id
      : typeof obj.sessionId === 'string'
        ? obj.sessionId
        : undefined;
  let finalText;
  let usage;

  if (obj.type === 'system' && obj.subtype === 'init') {
    events.push({ kind: 'status', text: `${label} session initialized (${sessionId ?? 'unknown'})` });
  } else if (obj.type === 'assistant' && obj.message && typeof obj.message === 'object') {
    const blocks = Array.isArray(obj.message.content) ? obj.message.content : [];
    for (const block of blocks) {
      if (!block || typeof block !== 'object') continue;
      if (block.type === 'tool_use') {
        events.push({
          kind: 'tool_call',
          text: `Tool: ${String(block.name ?? 'unknown')}`,
          data: { name: block.name, input: block.input },
        });
      } else if (block.type === 'thinking' && typeof block.thinking === 'string' && block.thinking.trim()) {
        events.push({ kind: 'thought', text: block.thinking.trim().slice(0, 400) });
      } else if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
        events.push({ kind: 'message', text: block.text.trim() });
      }
    }
  } else if (obj.type === 'result') {
    if (typeof obj.result === 'string' && obj.result.trim()) {
      finalText = obj.result.trim();
      events.push({ kind: obj.is_error === true ? 'error' : 'message', text: finalText });
    }
    if (obj.usage && typeof obj.usage === 'object') {
      usage = { ...obj.usage };
      if (typeof obj.total_cost_usd === 'number') {
        usage.total_cost_usd = obj.total_cost_usd;
      }
      events.push({ kind: 'usage', text: 'Usage recorded', data: usage });
    }
  } else if (obj.type === 'error') {
    events.push({ kind: 'error', text: String(obj.message ?? JSON.stringify(obj)) });
  } else if (typeof obj.text === 'string' && obj.text.trim()) {
    events.push({ kind: 'message', text: obj.text.trim() });
  }

  return { events, sessionId, finalText, usage };
}

// aip reports these failure kinds on its result line; mapped to z-crew's error kinds.
export const AIP_ERROR_KINDS = Object.freeze({
  rate_limited: 'rate_limit',
  out_of_credits: 'rate_limit',
  auth: 'auth_error',
  timeout: 'timeout',
  canceled: 'cancelled',
  error: 'runtime_error',
});

const AIP_PROFILE_RE = /^([a-z0-9][a-z0-9_-]{0,39})\/([\p{L}\p{N}][\p{L}\p{N}_.-]{0,63})$/u;

// Events of the CLI that aip runs, passed through by `aip exec --stream`.
// Session ids are dropped: z-crew resumes through the aip task id.
function parseAipInnerLine(line) {
  const obj = tryParseJson(line);
  if (!obj) return fallbackPlainLine(line);
  const type = String(obj.type ?? '');
  let parsed;
  if (type === 'thinking') {
    return { events: [] };
  } else if (/^(thread|item|turn)\./.test(type)) {
    parsed = DRIVERS['codex-cli'].parseOutputLine(line);
  } else if ((obj.part && typeof obj.part === 'object') || type === 'step_finish') {
    parsed = DRIVERS['opencode-cli'].parseOutputLine(line);
  } else if (type === 'init' || type === 'tool_result' || (type === 'message' && obj.role) || (type === 'result' && 'response' in obj)) {
    parsed = DRIVERS['gemini-cli'].parseOutputLine(line);
  } else {
    parsed = parseClaudeLikeLine(line, 'Worker');
  }
  return { events: parsed.events, finalText: parsed.finalText, usage: parsed.usage };
}

/** True for members bound to one account: they are never rerouted and never used as a fallback. */
export function isExplicitAccount(member) {
  return Boolean(member && DRIVERS[member.driver]?.capabilities?.explicitAccount);
}

export const DRIVERS = Object.freeze({
  'claude-cli': {
    id: 'claude-cli',
    displayName: 'Claude Code CLI',
    kind: 'cli',
    defaultBinary: 'claude',
    capabilities: {
      headless: true,
      streamingJson: true,
      resume: true,
      modelSelect: true,
      permissionModes: ['read_only', 'auto_edit', 'full'],
      notes: 'Uses claude -p --output-format stream-json --verbose with stdin prompt and --resume.',
    },
    buildInvocation(req, resolvedCommand) {
      const args = [
        '-p',
        '--output-format',
        'stream-json',
        '--verbose',
        '--permission-mode',
        mapClaudePermission(req.permissionMode),
      ];
      if (req.model) {
        args.push('--model', validateSafeArg(req.model, 'model'));
      }
      if (req.sessionId) {
        args.push('--resume', validateSafeArg(req.sessionId, 'sessionId'));
      }
      return { command: resolvedCommand, args, stdinText: req.prompt };
    },
    parseOutputLine(line) {
      return parseClaudeLikeLine(line, 'Claude');
    },
  },

  'codex-cli': {
    id: 'codex-cli',
    displayName: 'OpenAI Codex CLI',
    kind: 'cli',
    defaultBinary: 'codex',
    capabilities: {
      headless: true,
      streamingJson: true,
      resume: true,
      modelSelect: true,
      permissionModes: ['read_only', 'auto_edit', 'full'],
      notes: 'Uses codex exec --json --skip-git-repo-check -s <mode> - (and exec resume <id> --json -).',
    },
    buildInvocation(req, resolvedCommand) {
      if (req.sessionId) {
        const args = [
          'exec',
          'resume',
          validateSafeArg(req.sessionId, 'sessionId'),
          '--json',
          '--skip-git-repo-check',
        ];
        if (req.model) {
          args.push('-m', validateSafeArg(req.model, 'model'));
        }
        args.push('-');
        return { command: resolvedCommand, args, stdinText: req.prompt };
      }

      const args = [
        'exec',
        '--json',
        '--skip-git-repo-check',
        '-s',
        mapCodexSandbox(req.permissionMode),
      ];
      if (req.model) {
        args.push('-m', validateSafeArg(req.model, 'model'));
      }
      args.push('-');
      return { command: resolvedCommand, args, stdinText: req.prompt };
    },
    parseOutputLine(line) {
      const obj = tryParseJson(line);
      if (!obj) return fallbackPlainLine(line);

      const events = [];
      const sessionId = typeof obj.thread_id === 'string' ? obj.thread_id : undefined;
      let finalText;
      let usage;

      if (obj.type === 'thread.started' && sessionId) {
        events.push({ kind: 'status', text: `Codex thread started (${sessionId})` });
      } else if (obj.type === 'item.completed' && obj.item && typeof obj.item === 'object') {
        const item = obj.item;
        if (item.type === 'command_execution' && item.command) {
          events.push({
            kind: 'tool_call',
            text: `Exec: ${String(item.command).slice(0, 200)}`,
            data: { command: item.command, exit_code: item.exit_code },
          });
        } else if (typeof item.text === 'string' && item.text.trim()) {
          finalText = item.text.trim();
          events.push({ kind: 'message', text: finalText });
        }
      } else if (obj.type === 'turn.completed' && obj.usage && typeof obj.usage === 'object') {
        usage = obj.usage;
        events.push({ kind: 'usage', text: 'Turn completed', data: usage });
      } else if (obj.type === 'error' || obj.type === 'turn.failed') {
        events.push({ kind: 'error', text: String(obj.message ?? obj.error?.message ?? JSON.stringify(obj)) });
      }

      return { events, sessionId, finalText, usage };
    },
  },

  'grok-cli': {
    id: 'grok-cli',
    displayName: 'xAI Grok CLI',
    kind: 'cli',
    defaultBinary: 'grok',
    capabilities: {
      headless: true,
      streamingJson: true,
      resume: true,
      modelSelect: true,
      permissionModes: ['read_only', 'auto_edit', 'full'],
      notes: 'Uses grok --prompt-file <file> --output-format stream-json --permission-mode <mode>.',
    },
    buildInvocation(req, resolvedCommand) {
      const args = [
        '--prompt-file',
        req.promptFilePath,
        '--output-format',
        'stream-json',
        '--permission-mode',
        mapClaudePermission(req.permissionMode),
      ];
      if (req.model) {
        args.push('-m', validateSafeArg(req.model, 'model'));
      }
      if (req.sessionId) {
        args.push('-r', validateSafeArg(req.sessionId, 'sessionId'));
      }
      return { command: resolvedCommand, args };
    },
    parseOutputLine(line) {
      return parseClaudeLikeLine(line, 'Grok');
    },
  },

  'gemini-cli': {
    id: 'gemini-cli',
    displayName: 'Gemini CLI',
    kind: 'cli',
    defaultBinary: 'gemini',
    capabilities: {
      headless: true,
      streamingJson: true,
      resume: true,
      modelSelect: true,
      permissionModes: ['read_only', 'auto_edit', 'full'],
      notes: 'Uses gemini -o stream-json --approval-mode <mode> with stdin prompt and --resume.',
    },
    buildInvocation(req, resolvedCommand) {
      const args = ['-o', 'stream-json', '--approval-mode', mapGeminiApproval(req.permissionMode)];
      if (req.model) {
        args.push('-m', validateSafeArg(req.model, 'model'));
      }
      if (req.sessionId) {
        args.push('--resume', validateSafeArg(req.sessionId, 'sessionId'));
      }
      return { command: resolvedCommand, args, stdinText: req.prompt };
    },
    parseOutputLine(line) {
      const obj = tryParseJson(line);
      if (!obj) return fallbackPlainLine(line);

      const events = [];
      const sessionId = typeof obj.session_id === 'string' ? obj.session_id : undefined;
      let finalText;
      let usage;

      if (obj.type === 'init') {
        events.push({ kind: 'status', text: `Gemini session initialized (${sessionId ?? 'unknown'})` });
      } else if (obj.type === 'message' && obj.role === 'assistant') {
        const content = typeof obj.content === 'string' ? obj.content : extractTextBlocks(obj.content).join('\n');
        if (content.trim()) {
          finalText = content.trim();
          events.push({ kind: 'message', text: finalText });
        }
      } else if (obj.type === 'tool_use') {
        events.push({
          kind: 'tool_call',
          text: `Tool: ${String(obj.tool_name ?? obj.name ?? 'unknown')}`,
          data: obj,
        });
      } else if (obj.type === 'tool_result') {
        events.push({ kind: 'status', text: `Tool result: ${String(obj.status ?? 'ok')}` });
      } else if (obj.type === 'result') {
        if (typeof obj.response === 'string' && obj.response.trim()) {
          finalText = obj.response.trim();
          events.push({ kind: 'message', text: finalText });
        }
        if (obj.stats && typeof obj.stats === 'object') {
          usage = obj.stats;
          events.push({ kind: 'usage', text: 'Usage stats recorded', data: usage });
        }
      } else if (obj.type === 'error') {
        events.push({ kind: 'error', text: String(obj.message ?? JSON.stringify(obj)) });
      }

      return { events, sessionId, finalText, usage };
    },
  },

  'opencode-cli': {
    id: 'opencode-cli',
    displayName: 'OpenCode CLI',
    kind: 'cli',
    defaultBinary: 'opencode',
    capabilities: {
      headless: true,
      streamingJson: true,
      resume: true,
      modelSelect: true,
      permissionModes: ['read_only', 'auto_edit', 'full'],
      notes: 'Uses opencode run --format json -f <promptFile> (--agent plan for read_only, --auto for full) with optional -s session.',
    },
    buildInvocation(req, resolvedCommand) {
      const args = ['run', '--format', 'json'];
      if (req.permissionMode === 'read_only') {
        args.push('--agent', 'plan');
      } else if (req.permissionMode === 'full') {
        args.push('--auto');
      }
      if (req.model) {
        args.push('-m', validateSafeArg(req.model, 'model'));
      }
      if (req.sessionId) {
        args.push('-s', validateSafeArg(req.sessionId, 'sessionId'));
      }
      // -f/--file is variadic in opencode run, so terminate options with `--` before the positional message.
      args.push('-f', req.promptFilePath, '--', 'Follow all instructions in the attached prompt file.');
      return { command: resolvedCommand, args };
    },
    parseOutputLine(line) {
      const obj = tryParseJson(line);
      if (!obj) return fallbackPlainLine(line);

      const events = [];
      const sessionId =
        typeof obj.sessionID === 'string'
          ? obj.sessionID
          : typeof obj.session_id === 'string'
            ? obj.session_id
            : undefined;
      let finalText;
      let usage;

      if (obj.type === 'text' && obj.part && typeof obj.part === 'object' && typeof obj.part.text === 'string') {
        finalText = obj.part.text.trim();
        if (finalText) events.push({ kind: 'message', text: finalText });
      } else if (obj.type === 'tool_use') {
        const part = obj.part && typeof obj.part === 'object' ? obj.part : obj;
        events.push({ kind: 'tool_call', text: `Tool: ${String(part.tool ?? part.name ?? 'tool_use')}`, data: part });
      } else if (obj.type === 'step_finish' && (obj.part?.tokens || typeof obj.part?.cost === 'number')) {
        usage = {
          ...(obj.part?.tokens && typeof obj.part.tokens === 'object' ? obj.part.tokens : {}),
          ...(typeof obj.part?.cost === 'number' ? { total_cost_usd: obj.part.cost } : {}),
        };
        events.push({ kind: 'usage', text: 'Step finished', data: usage });
      } else if (obj.type === 'error') {
        events.push({ kind: 'error', text: JSON.stringify(obj) });
      }

      return { events, sessionId, finalText, usage };
    },
  },

  'aip-cli': {
    id: 'aip-cli',
    displayName: 'aip profile (one explicit account)',
    kind: 'cli',
    defaultBinary: 'aip',
    capabilities: {
      headless: true,
      streamingJson: true,
      resume: true,
      modelSelect: true,
      permissionModes: ['read_only', 'auto_edit'],
      explicitAccount: true,
      notes:
        'Runs `aip exec <tool> <profile> --stream` on the aip profile in customArgs[0] ("codex/work"). ' +
        'Never fails over and is never picked by role or as a fallback; a profile in cooldown fails the job with aip\'s reason. No full access.',
    },
    buildInvocation(req, resolvedCommand, member) {
      const match = AIP_PROFILE_RE.exec(String(member?.customArgs?.[0] ?? ''));
      if (!match) {
        throw new Error(`aip member '${member?.id}' needs customArgs ["<tool>/<profile>"], for example ["codex/work"].`);
      }
      if (req.permissionMode === 'full') {
        throw new Error('aip never grants full access; dispatch with permissionMode read_only or auto_edit.');
      }
      const args = req.sessionId
        ? ['resume', validateSafeArg(req.sessionId, 'sessionId'), '--stream']
        : ['exec', match[1], match[2], '--stream', '--cwd', req.cwd,
          '--sandbox', req.permissionMode === 'read_only' ? 'read-only' : 'workspace-write'];
      if (req.model) {
        args.push('--model', validateSafeArg(req.model, 'model'));
      }
      args.push('-');
      return { command: resolvedCommand, args, stdinText: req.prompt };
    },
    parseOutputLine(line) {
      const obj = tryParseJson(line);
      if (!obj || typeof obj.type !== 'string' || !obj.type.startsWith('aip.')) {
        return parseAipInnerLine(line);
      }
      const t = obj.task && typeof obj.task === 'object' ? obj.task : {};
      if (obj.type === 'aip.task') {
        return {
          sessionId: t.id,
          events: [{ kind: 'status', text: `aip task ${t.id} on ${t.tool}/${t.profile} (${t.sandbox})` }],
        };
      }
      if (obj.type === 'aip.result') {
        if (obj.status === 'succeeded') {
          const text = String(t.lastMessage ?? '').trim();
          return { events: [], finalText: text || undefined };
        }
        const kind = obj.errorKind || t.errorKind || 'error';
        const message = String(obj.error || t.error || `aip task ${obj.status}`);
        return {
          events: [{ kind: 'error', text: `aip: ${message}`, data: { errorKind: kind, retryAfterSec: obj.retryAfterSec, retryAt: obj.retryAt ?? t.retryAt } }],
          workerError: { kind: AIP_ERROR_KINDS[kind] ?? 'runtime_error', message },
        };
      }
      return { events: [] }; // aip.heartbeat
    },
  },

  'generic-cli': {
    id: 'generic-cli',
    displayName: 'Generic CLI Template',
    kind: 'cli',
    defaultBinary: '',
    capabilities: {
      headless: true,
      streamingJson: false,
      resume: false,
      modelSelect: true,
      permissionModes: ['read_only', 'auto_edit', 'full'],
      notes: 'Custom binary with arg template tokens: {prompt}, {promptFile}, {model}, {cwd}, {permission}.',
    },
    buildInvocation(req, resolvedCommand, member) {
      const template = Array.isArray(member?.customArgs) ? member.customArgs : [];
      const rawJoined = template.join(' ');
      const usesPromptToken = rawJoined.includes('{prompt}') || rawJoined.includes('{promptFile}');
      const args = template.map((token) =>
        String(token)
          .replaceAll('{prompt}', req.prompt)
          .replaceAll('{promptFile}', req.promptFilePath)
          .replaceAll('{model}', req.model ?? '')
          .replaceAll('{cwd}', req.cwd)
          .replaceAll('{permission}', req.permissionMode),
      );
      return {
        command: resolvedCommand,
        args,
        stdinText: usesPromptToken ? undefined : req.prompt,
      };
    },
    parseOutputLine(line) {
      const obj = tryParseJson(line);
      if (!obj) {
        const trimmed = String(line || '').trim();
        if (!trimmed) return { events: [] };
        return { events: [{ kind: 'message', text: trimmed }], finalText: trimmed };
      }
      const events = [];
      let finalText;
      if (typeof obj.result === 'string' && obj.result.trim()) {
        finalText = obj.result.trim();
        events.push({ kind: 'message', text: finalText });
      } else if (typeof obj.text === 'string' && obj.text.trim()) {
        finalText = obj.text.trim();
        events.push({ kind: 'message', text: finalText });
      } else if (obj.type === 'error') {
        events.push({ kind: 'error', text: String(obj.message ?? JSON.stringify(obj)) });
      } else {
        events.push({ kind: 'stdout', text: JSON.stringify(obj) });
      }
      return { events, finalText };
    },
  },

  mock: {
    id: 'mock',
    displayName: 'Mock Worker (Builtin)',
    kind: 'builtin',
    defaultBinary: process.execPath,
    capabilities: {
      headless: true,
      streamingJson: true,
      resume: true,
      modelSelect: true,
      permissionModes: ['read_only', 'auto_edit', 'full'],
      notes: 'Deterministic built-in worker for tests ([MOCK_FAIL:...], [MOCK_WRITE:...], [MOCK_SLEEP:...]).',
    },
    buildInvocation(req, _resolvedCommand, member) {
      const workerScript = path.join(__dirname, 'mock-worker.mjs');
      const env = {
        ZCREW_MEMBER_ID: member?.id ?? 'mock',
      };
      if (req.sessionId) {
        env.MOCK_SESSION_ID = req.sessionId;
      }
      return {
        command: process.execPath,
        args: [workerScript],
        stdinText: req.prompt,
        env,
      };
    },
    parseOutputLine(line) {
      const obj = tryParseJson(line);
      if (!obj) return fallbackPlainLine(line);

      const events = [];
      const sessionId = typeof obj.session_id === 'string' ? obj.session_id : undefined;
      let finalText;
      let usage;

      if (obj.type === 'init') {
        events.push({ kind: 'status', text: `Mock session initialized (${sessionId ?? 'unknown'})` });
      } else if (obj.type === 'thought' && typeof obj.text === 'string') {
        events.push({ kind: 'thought', text: obj.text });
      } else if (obj.type === 'status' && typeof obj.text === 'string') {
        events.push({ kind: 'status', text: obj.text });
      } else if (obj.type === 'tool_call') {
        events.push({ kind: 'tool_call', text: `Tool: ${String(obj.name ?? 'tool')}`, data: obj });
      } else if (obj.type === 'message' && typeof obj.text === 'string') {
        events.push({ kind: 'message', text: obj.text });
      } else if (obj.type === 'error' && typeof obj.text === 'string') {
        events.push({ kind: 'error', text: obj.text });
      } else if (obj.type === 'result') {
        if (typeof obj.result === 'string') finalText = obj.result;
        if (obj.usage && typeof obj.usage === 'object') {
          usage = obj.usage;
          events.push({ kind: 'usage', text: 'Usage recorded', data: usage });
        }
      }

      return { events, sessionId, finalText, usage };
    },
  },
});

export const VALID_DRIVER_IDS = Object.freeze(Object.keys(DRIVERS));

export function getDriver(driverId) {
  const driver = DRIVERS[driverId];
  if (!driver) {
    throw new Error(`Unknown driver '${driverId}'. Valid drivers: ${VALID_DRIVER_IDS.join(', ')}`);
  }
  return driver;
}

export function listDrivers() {
  return VALID_DRIVER_IDS.map((id) => {
    const d = DRIVERS[id];
    return {
      id: d.id,
      displayName: d.displayName,
      kind: d.kind,
      defaultBinary: d.defaultBinary,
      capabilities: d.capabilities,
    };
  });
}

export function resolveMemberBinaryName(member) {
  const driver = getDriver(member.driver);
  if (member.binaryOverride && String(member.binaryOverride).trim()) {
    return String(member.binaryOverride).trim();
  }
  return driver.defaultBinary;
}

export function ensureMockWorkerExists() {
  return fs.existsSync(path.join(__dirname, 'mock-worker.mjs'));
}

function toFiniteNonNeg(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

export function normalizeUsage(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const inputTokens = toFiniteNonNeg(raw.inputTokens ?? raw.input_tokens ?? raw.input ?? raw.prompt_tokens);
  const outputTokens = toFiniteNonNeg(raw.outputTokens ?? raw.output_tokens ?? raw.output ?? raw.completion_tokens);
  const cachedTokens = toFiniteNonNeg(
    raw.cachedTokens ?? raw.cached_input_tokens ?? raw.cache_read_input_tokens ?? raw.cache?.read,
  );
  const reasoningTokens = toFiniteNonNeg(
    raw.reasoningTokens ?? raw.reasoning_output_tokens ?? raw.reasoning,
  );
  const explicitTotal = raw.totalTokens ?? raw.total_tokens ?? raw.total;
  const totalTokens =
    typeof explicitTotal === 'number' && Number.isFinite(explicitTotal) && explicitTotal >= 0
      ? explicitTotal
      : inputTokens + outputTokens;
  const explicitCost = raw.costUsd ?? raw.total_cost_usd ?? raw.cost;
  const costUsd =
    typeof explicitCost === 'number' && Number.isFinite(explicitCost) && explicitCost >= 0
      ? explicitCost
      : null;

  return { inputTokens, outputTokens, cachedTokens, reasoningTokens, totalTokens, costUsd };
}

export function mergeUsage(prev, next) {
  const a = normalizeUsage(prev);
  const b = normalizeUsage(next);
  if (!a) return b;
  if (!b) return a;
  const costUsd =
    a.costUsd === null && b.costUsd === null
      ? null
      : Number(((a.costUsd ?? 0) + (b.costUsd ?? 0)).toFixed(6));
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cachedTokens: a.cachedTokens + b.cachedTokens,
    reasoningTokens: a.reasoningTokens + b.reasoningTokens,
    totalTokens: a.totalTokens + b.totalTokens,
    costUsd,
  };
}

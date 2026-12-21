import fs from 'node:fs';
import path from 'node:path';

function emit(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

const prompt = await readStdin();
const sessionId = process.env.MOCK_SESSION_ID || `mock-${Date.now().toString(36)}`;
emit({ type: 'init', session_id: sessionId });
emit({ type: 'thought', text: `Mock worker processing prompt (${prompt.length} chars)` });

const sleepMatch = prompt.match(/\[MOCK_SLEEP:(\d+)\]/);
if (sleepMatch) {
  const ms = Math.min(Number(sleepMatch[1]), 15_000);
  await new Promise((resolve) => setTimeout(resolve, ms));
}

const failMatch = prompt.match(/\[MOCK_FAIL:([a-z0-9_-]+)\]/i);
if (failMatch) {
  const kind = failMatch[1].toLowerCase();
  const messages = {
    rate_limit: 'HTTP 429 rate limit reached: 5-hour quota exceeded.',
    quota: 'Error: insufficient_quota / usage limit reached.',
    auth: 'Error: 401 unauthorized - not logged in, login required.',
    sandbox: 'windows sandbox failed: helper_unknown_error: setup refresh had errors',
    exit1: 'Mock worker forced failure (exit 1).',
  };
  const msg = messages[kind] || `Mock worker failed (${kind})`;
  process.stderr.write(`${msg}\n`);
  emit({ type: 'error', text: msg });
  process.exit(1);
}

const writeRegex = /\[MOCK_WRITE:([^=\]\r\n]+)=([^\]\r\n]*)\]/g;
let written = 0;
let m;
while ((m = writeRegex.exec(prompt)) !== null) {
  const relPath = m[1].trim();
  const content = m[2];
  const target = path.resolve(process.cwd(), relPath);
  if (!target.startsWith(path.resolve(process.cwd()))) continue;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${content}\n`, 'utf8');
  emit({ type: 'tool_call', name: 'write_file', path: relPath });
  written++;
}

const member = process.env.ZCREW_MEMBER_ID || 'mock';
const summary = `Mock worker (${member}) completed. Files written: ${written}.`;
emit({ type: 'message', text: summary });
emit({ type: 'result', result: summary, usage: { input_tokens: 10, output_tokens: 12 } });

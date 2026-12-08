#!/usr/bin/env node
/**
 * PostToolUse Vibe Guard Hook for Z-Craft
 * Intercepts UI file modifications to audit for AI-slop violations and prompt self-correction.
 */

import fs from 'node:fs';
import path from 'node:path';
import { lintUiContent } from './lib/anti-slop-linter.mjs';

function readStdin() {
  return new Promise((resolve) => {
    let raw = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => (raw += c));
    process.stdin.on('end', () => resolve(raw));
    process.stdin.on('error', () => resolve(raw));
  });
}

async function main() {
  const raw = await readStdin();
  let ev;
  try {
    ev = JSON.parse(raw || '{}');
  } catch {
    return;
  }

  const isAntigravity = Boolean(ev.toolCall || ev.hookEventName || ev.workspacePaths);
  if (isAntigravity && ev.error) {
    process.stdout.write('{}');
    return;
  }

  const tool = ev.toolCall?.name || ev.tool_name || '';
  const input = ev.toolCall?.args || ev.tool_input || {};
  const cwd = ev.cwd || ev.workspacePaths?.[0] || process.cwd();

  // Extract file path & content if available
  const filePath = input.Path || input.path || input.file_path || input.TargetFile || '';

  // Check if target is a UI file
  const isUiFile = /\.(tsx|jsx|html|vue|svelte|xaml)$/i.test(filePath);
  if (!isUiFile) {
    if (isAntigravity) process.stdout.write('{}');
    return;
  }

  // Prefer reading saved file from disk so edit_file partial replacements get full-file context and line numbers
  let content = '';
  const resolvedPath = filePath && !path.isAbsolute(filePath) ? path.resolve(cwd, filePath) : filePath;
  if (resolvedPath && fs.existsSync(resolvedPath)) {
    try {
      content = fs.readFileSync(resolvedPath, 'utf8');
    } catch {
      content = '';
    }
  }
  if (!content) {
    content = input.Content || input.content || input.Replacement || input.replacement || '';
  }

  if (!content) {
    if (isAntigravity) process.stdout.write('{}');
    return;
  }

  const report = lintUiContent(content, path.basename(filePath), cwd);
  if (report.violations.length > 0 && report.errorCount > 0) {
    const errorDetails = report.violations
      .filter(v => v.severity === 'error')
      .slice(0, 3)
      .map(v => `• [${v.ruleId}] Line ${v.line}: ${v.message} (${v.fixHint})`)
      .join('\n');

    if (isAntigravity) {
      process.stdout.write(JSON.stringify({
        overwriteResult: `Updated ${path.basename(filePath)}.\n\n[z-craft] Anti-Slop Alert (${report.errorCount} error(s)):\n${errorDetails}\nFix these MUST violations or run 'zcraft_lint_ui'.`
      }));
      return;
    }

    const reminder = {
      hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        additionalContext: `✨ [z-craft] Anti-Slop Alert on ${path.basename(filePath)}:\n${errorDetails}\nRun 'zcraft_lint_ui' to audit full software craftsmanship.`
      }
    };
    process.stdout.write(JSON.stringify(reminder));
    return;
  }

  if (isAntigravity) {
    process.stdout.write('{}');
  }
}

main().catch(() => {});

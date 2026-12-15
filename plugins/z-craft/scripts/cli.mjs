#!/usr/bin/env node
/**
 * Z-Craft CLI Facade
 * Canonical Anti-Slop Linter, WCAG Token Auditor, UX Spec Generator, Preview & Checkpoints.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  lintUiFiles,
  lintDiff,
  auditTokens,
  SLOP_RULES
} from './lib/anti-slop-linter.mjs';
import { generateMicroSpec } from './lib/spec-generator.mjs';
import { generateCanvasWidget } from './lib/generative-canvas.mjs';
import { auditCanvasPreview } from './lib/visual-regression.mjs';
import { createCheckpoint, listCheckpoints, restoreCheckpoint } from './lib/time-machine.mjs';
import { scaffoldComponent } from './lib/scaffolder.mjs';
import { buildDesignTokens, formatTokensCss, formatTokensDtcg } from './lib/design-tokens.mjs';

const [, , cmd, ...args] = process.argv;
const cwd = process.cwd();

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function printHelp() {
  console.log(`
z-craft: Autonomous Software Craftsmanship & Canonical Design System Engine

Usage:
  node scripts/cli.mjs spec "<prompt>" [--persist] [--project <name>] [--page <name>] [--output-dir <dir>] [--force] [--tokens css|dtcg|both] [--profile enterprise|expressive] [--archetype <id>] [--lang vi|en] [--density 1-10] [--motion 1-10] [--variance 1-10] [--brand #hex] [--json]
  node scripts/cli.mjs tokens [--format css|dtcg|summary] [--brand #hex] [--profile enterprise|expressive] [--archetype <id>] [--density 1-10] [--motion 1-10] [--variance 1-10] [--out <file>]
  node scripts/cli.mjs scaffold <Title> [react|wpf|winforms] [--lang vi|en]
  node scripts/cli.mjs lint --diff [--profile enterprise|expressive] [--json]
  node scripts/cli.mjs lint --tokens <css-file> [--json]
  node scripts/cli.mjs lint [file/dir] [--profile ...] [--json]
  node scripts/cli.mjs preview "<title>" [out] [--tokens] [--brand #hex] [--density 1-10] [--profile enterprise|expressive] [--archetype <id>]
  node scripts/cli.mjs visual-audit <html-file>
  node scripts/cli.mjs checkpoint create <name> [files...]
  node scripts/cli.mjs checkpoint list
  node scripts/cli.mjs checkpoint restore <id|name>
  node scripts/cli.mjs status
`);
}

function getModifiedGitFiles(dir) {
  const res = spawnSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8', windowsHide: true });
  if (res.status !== 0 || !res.stdout) return [];
  return res.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => line.slice(3).trim().replace(/^"(.*)"$/, '$1'))
    .filter((p) => fs.existsSync(path.join(dir, p)) && fs.statSync(path.join(dir, p)).isFile());
}

function parseLintFlags(rawArgs) {
  let diff = false;
  let tokensFile = null;
  let profile = undefined;
  let asJson = false;
  const positional = [];

  for (let i = 0; i < rawArgs.length; i++) {
    const a = rawArgs[i];
    if (a === '--diff') diff = true;
    else if (a === '--json') asJson = true;
    else if (a === '--tokens') tokensFile = rawArgs[++i] || '';
    else if (a === '--profile') profile = rawArgs[++i];
    else positional.push(a);
  }
  return { diff, tokensFile, profile, asJson, positional };
}

function parseCommonFlags(rawArgs) {
  const opts = { positional: [] };
  const TOKEN_FORMATS = new Set(['css', 'dtcg', 'both']);
  for (let i = 0; i < rawArgs.length; i++) {
    const a = rawArgs[i];
    if (a === '--persist') opts.persist = true;
    else if (a === '--force') opts.force = true;
    else if (a === '--json') opts.asJson = true;
    else if (a === '--tokens') {
      const next = rawArgs[i + 1];
      if (next && TOKEN_FORMATS.has(next)) {
        opts.tokensArg = rawArgs[++i];
      } else {
        opts.tokensFlag = true;
      }
    } else if (a === '--project') opts.projectName = rawArgs[++i] || '';
    else if (a === '--page') opts.page = rawArgs[++i] || '';
    else if (a === '--output-dir') opts.outputDir = rawArgs[++i] || '';
    else if (a === '--profile') opts.profile = rawArgs[++i];
    else if (a === '--archetype') opts.archetype = rawArgs[++i];
    else if (a === '--lang') opts.language = rawArgs[++i];
    else if (a === '--density') opts.density = Number(rawArgs[++i]);
    else if (a === '--motion') opts.motion = Number(rawArgs[++i]);
    else if (a === '--variance') opts.variance = Number(rawArgs[++i]);
    else if (a === '--brand') opts.brandHex = rawArgs[++i] || '';
    else if (a === '--format') opts.format = rawArgs[++i] || '';
    else if (a === '--out') opts.out = rawArgs[++i] || '';
    else opts.positional.push(a);
  }
  return opts;
}

switch (cmd) {
  case 'spec': {
    const opts = parseCommonFlags(args);
    const prompt = opts.positional.join(' ');
    if (!prompt) {
      console.error('Error: Please provide a prompt or feature description.');
      process.exit(1);
    }
    const spec = generateMicroSpec(prompt, {
      cwd,
      format: opts.asJson ? 'json' : 'markdown',
      profile: opts.profile,
      archetype: opts.archetype,
      language: opts.language,
      density: opts.density,
      motion: opts.motion,
      variance: opts.variance,
      brandHex: opts.brandHex,
      persist: Boolean(opts.persist),
      projectName: opts.projectName,
      page: opts.page,
      outputDir: opts.outputDir,
      force: Boolean(opts.force),
      tokenFormat: opts.tokensArg
    });
    console.log(typeof spec === 'string' ? spec : JSON.stringify(spec, null, 2));
    break;
  }

  case 'tokens': {
    const opts = parseCommonFlags(args);
    const format = opts.format || 'css';
    const bundle = buildDesignTokens({
      profile: opts.profile,
      archetype: opts.archetype,
      brandHex: opts.brandHex,
      density: opts.density,
      motion: opts.motion,
      variance: opts.variance
    });
    const output = format === 'dtcg'
      ? formatTokensDtcg(bundle)
      : format === 'summary'
      ? JSON.stringify({ profile: bundle.profile, dials: bundle.dials, brandDerivation: bundle.brandDerivation, swatches: bundle.swatches }, null, 2)
      : formatTokensCss(bundle);
    if (opts.out) {
      const outPath = path.isAbsolute(opts.out) ? opts.out : path.join(cwd, opts.out);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, output, 'utf8');
      console.log(`Generated ${format} tokens: ${outPath}`);
    } else {
      console.log(output);
    }
    break;
  }

  case 'scaffold': {
    const opts = parseCommonFlags(args);
    const title = opts.positional[0];
    const framework = opts.positional[1] || 'react';
    if (!title) {
      console.error('Error: Please provide a component title.');
      process.exit(1);
    }
    const res = scaffoldComponent(title, { framework, language: opts.language });
    console.log(`// File: ${res.filename} (${res.framework})\n${res.code}`);
    break;
  }

  case 'lint': {
    const { diff, tokensFile, profile, asJson, positional } = parseLintFlags(args);

    if (tokensFile !== null) {
      const fullPath = path.isAbsolute(tokensFile) ? tokensFile : path.join(cwd, tokensFile);
      if (!tokensFile || !fs.existsSync(fullPath)) {
        console.error(`Error: Token file '${tokensFile}' not found.`);
        process.exit(2);
      }
      const audit = auditTokens(fs.readFileSync(fullPath, 'utf8'));
      if (asJson) {
        console.log(JSON.stringify({ mode: 'tokens', file: tokensFile, ...audit }, null, 2));
      } else {
        console.log(`z-craft token contrast audit: ${tokensFile} (text >= 4.5:1, input/focus >= 3.0:1)`);
        for (const f of audit.failures) {
          console.log(`  ERROR AS-08 ${f.text} on ${f.surface}: ${f.ratio.toFixed(2)}:1 (needs ${f.minimum}:1) [${f.scope}]`);
        }
        console.log(`Summary: ${audit.checked.length} pair(s) checked, ${audit.failures.length} failure(s).`);
      }
      process.exit(audit.passed ? 0 : 1);
    }

    if (diff) {
      const report = lintDiff(cwd, { profile });
      if (asJson) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(`z-craft diff lint (${report.source}, profile ${report.profile}): ${report.fileCount} file(s)`);
        for (const r of report.files) {
          if (r.violations.length === 0) continue;
          console.log(`\n${r.file} (Score: ${r.score}/100)`);
          for (const v of r.violations) {
            console.log(`  [${v.severity.toUpperCase()}] Line ${v.line} [${v.ruleId} ${v.name}]: ${v.message}`);
            console.log(`     Fix: ${v.fixHint}`);
          }
        }
        console.log(`\nSummary: ${report.errorCount} error(s), ${report.warningCount} warning(s) across ${report.fileCount} file(s).`);
      }
      process.exit(report.passed ? 0 : 1);
    }

    const target = positional[0] || '.';
    const fullPath = path.isAbsolute(target) ? target : path.join(cwd, target);
    if (!fs.existsSync(fullPath)) {
      console.error(`Error: Path '${target}' does not exist.`);
      process.exit(1);
    }

    const results = lintUiFiles([fullPath], cwd, { profile });
    const totalErrors = results.reduce((acc, r) => acc + r.errorCount, 0);
    const totalWarnings = results.reduce((acc, r) => acc + r.warningCount, 0);

    if (asJson) {
      console.log(JSON.stringify({ files: results, errorCount: totalErrors, warningCount: totalWarnings }, null, 2));
    } else {
      console.log(`z-craft: Linted ${results.length} file(s) for Canonical Anti-Slop compliance...`);
      for (const r of results) {
        if (r.violations.length > 0) {
          console.log(`\n${r.file} (Score: ${r.score}/100)`);
          for (const v of r.violations) {
            console.log(`  [${v.severity.toUpperCase()}] Line ${v.line} [${v.ruleId} ${v.name}]: ${v.message}`);
            console.log(`     Fix: ${v.fixHint}`);
          }
        }
      }
      console.log(`\nSummary: ${totalErrors} error(s), ${totalWarnings} warning(s) across ${results.length} file(s).`);
    }
    process.exit(totalErrors > 0 ? 1 : 0);
  }

  case 'preview': {
    const opts = parseCommonFlags(args);
    const title = opts.positional[0] || 'Feature Preview';
    const outPath = opts.positional[1] || opts.out || path.join(cwd, '.zero-craft', 'preview.html');
    const widget = generateCanvasWidget({
      title,
      savePath: outPath,
      includeTokens: Boolean(opts.tokensFlag || opts.tokensArg || opts.brandHex || opts.archetype),
      brandHex: opts.brandHex,
      density: opts.density,
      profile: opts.profile,
      archetype: opts.archetype
    });
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, widget.html, 'utf8');
    const visual = auditCanvasPreview(widget);
    console.log(`Generated interactive preview: ${outPath}`);
    console.log(`Visual regression: ${visual.summary}`);
    for (const f of visual.findings) {
      console.log(`  [${f.severity}] ${f.id}: ${f.message}`);
    }
    break;
  }

  case 'visual-audit': {
    const target = args[0];
    if (!target) {
      console.error('Error: Provide an HTML file path.');
      process.exit(1);
    }
    const fullPath = path.isAbsolute(target) ? target : path.join(cwd, target);
    const html = fs.readFileSync(fullPath, 'utf8');
    const visual = auditCanvasPreview(html);
    console.log(JSON.stringify(visual, null, 2));
    process.exit(visual.findings.some((f) => f.severity === 'P1') ? 1 : 0);
  }

  case 'checkpoint': {
    const sub = args[0] || 'list';
    if (sub === 'create') {
      const name = args[1] || 'vibe';
      const explicitFiles = args.slice(2);
      const filesToSave = explicitFiles.length > 0 ? explicitFiles : getModifiedGitFiles(cwd);
      const res = createCheckpoint(cwd, name, filesToSave);
      console.log(`Created checkpoint: ${res.snapshotId} (${res.name}, ${res.fileCount} file(s))`);
    } else if (sub === 'restore') {
      const idOrName = args[1];
      if (!idOrName) {
        console.error('Error: Please provide snapshot ID or name to restore.');
        process.exit(1);
      }
      const res = restoreCheckpoint(cwd, idOrName);
      if (!res.success) {
        console.error(res.message);
        process.exit(1);
      }
      console.log(res.message);
    } else {
      const list = listCheckpoints(cwd);
      console.log(`z-craft: Found ${list.length} checkpoint(s):`);
      for (const c of list) {
        console.log(`- [${c.id}] ${c.name} (${c.createdAt}) - ${c.fileCount} file(s)`);
      }
    }
    break;
  }

  case 'status': {
    const list = listCheckpoints(cwd);
    const refsDir = path.resolve(__dirname, '..', 'skills', 'z-craft', 'references');
    const refs = fs.existsSync(refsDir) ? fs.readdirSync(refsDir).filter((f) => f.endsWith('.md')).sort() : [];
    console.log(`z-craft: Active`);
    console.log(`- Total checkpoints: ${list.length}`);
    console.log(`- Bundled references (${refs.length}): ${refs.join(', ')}`);
    console.log(`- Canonical anti-slop rules active (${SLOP_RULES.length}): ${SLOP_RULES.map((r) => r.id).join(', ')}`);
    break;
  }

  default:
    printHelp();
    break;
}

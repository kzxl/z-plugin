#!/usr/bin/env node
/**
 * dlc-web packaging + gate check smoke tests.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  discoverDlcExtensions,
  loadDlcRules,
  loadDlcGateChecks,
} from '../packages/z-runtime/src/index.mjs';
import dlcWeb, { rules, synonyms, concepts, gateChecks, activateDlc } from '../extensions/dlc-web/index.mjs';
import { ZRuntime } from '../packages/z-runtime/src/index.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const extensionsDir = path.join(root, 'extensions');

function ok(cond, msg) {
  if (!cond) {
    const err = new Error(`FAIL: ${msg}`);
    console.error(err.message);
    throw err;
  }
  console.log('  ok  ', msg);
}

async function main() {
  console.log('dlc-web: manifest & packaging');

  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'extensions/dlc-web/z-plugin.manifest.json'), 'utf8'));
  const expectedVersion = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  ok(manifest.id === 'dlc-web', 'manifest id');
  ok(manifest.version === expectedVersion, 'manifest version matches package');
  ok(manifest.kind === 'extension-dlc', 'kind extension-dlc');
  ok(manifest.contributions.gateChecks.length === 6, '6 gate checks');
  ok(Object.keys(rules).length === 6, '6 web rules');
  ok(Array.isArray(concepts) && concepts.length === 5, '5 concepts');
  ok(Boolean(synonyms.tailwind), 'synonyms include tailwind');

  console.log('dlc-web: gate checkers');

  ok(gateChecks.checkClientSecretLeak('const x = process.env.API_SECRET;', 'app/page.tsx', 1), 'catches API_SECRET');
  ok(!gateChecks.checkClientSecretLeak('const x = process.env.NEXT_PUBLIC_APP_NAME;', 'app/page.tsx', 1), 'allows public name');
  ok(gateChecks.checkMissingImgAlt('<img src="/a.png" />', 'Hero.tsx', 2), 'catches missing alt');
  ok(!gateChecks.checkMissingImgAlt('<img src="/a.png" alt="Chart" />', 'Hero.tsx', 2), 'allows alt');
  ok(
    gateChecks.checkArbitraryTailwind('className="text-[#112233] bg-[#445566] p-[13px]"', 'Card.tsx', 3),
    'catches arbitrary cluster'
  );
  ok(
    gateChecks.checkUseClientFetch('await fetch("https://api.example.com/orders")', 'app/orders/page.tsx', 10),
    'catches page fetch'
  );
  ok(gateChecks.checkFocusOutlineRemoved('className="outline-none"', 'Button.tsx', 4), 'catches outline-none');
  ok(!gateChecks.checkFocusOutlineRemoved('className="outline-none focus-visible:ring-2"', 'Button.tsx', 4), 'allows focus-visible');
  ok(gateChecks.checkRawImgInNextApp('<img src="/hero.png" alt="Hero" />', 'app/page.tsx', 8), 'catches raw img in app');

  console.log('dlc-web: held-out fixtures');
  const heldOutBad = path.join(root, 'bench/fixtures/dlc-web/held-out/app/page.tsx');
  const heldOutClean = path.join(root, 'bench/fixtures/dlc-web/held-out/app/clean/page.tsx');
  const badLines = fs.readFileSync(heldOutBad, 'utf8').split(/\r?\n/);
  const cleanLines = fs.readFileSync(heldOutClean, 'utf8').split(/\r?\n/);
  const runAll = (line, file, i) =>
    Object.values(gateChecks)
      .map((fn) => fn(line, file, i + 1))
      .filter(Boolean);
  const badHits = badLines.flatMap((line, i) => runAll(line, 'app/page.tsx', i));
  const cleanHits = cleanLines.flatMap((line, i) => runAll(line, 'app/clean/page.tsx', i));
  ok(badHits.some((h) => /WEB-CLIENT-SECRET/.test(h.rule)), 'held-out catches client secret');
  ok(badHits.some((h) => /WEB-FOCUS-NONE/.test(h.rule)), 'held-out catches outline-none');
  ok(badHits.some((h) => /WEB-RAW-IMG/.test(h.rule)), 'held-out catches raw img');
  ok(badHits.some((h) => /WEB-ARBITRARY-TAILWIND/.test(h.rule)), 'held-out catches arbitrary Tailwind');
  ok(cleanHits.length === 0, `held-out clean page stays clean (got ${cleanHits.length})`);

  const runtime = new ZRuntime();
  let activated = false;
  runtime.eventBus.on('dlc:activated', (e) => {
    if (e.id === 'dlc-web') activated = true;
  });
  ok(activateDlc(runtime) === true, 'activateDlc');
  ok(activated, 'dlc:activated event');
  ok(dlcWeb.id === 'dlc-web', 'default export id');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'z-dlc-web-'));
  try {
    fs.writeFileSync(path.join(tmp, '.project-rule.md'), 'extensions: [dlc-web]\n');
    const found = discoverDlcExtensions({ cwd: tmp, extraDirs: [extensionsDir] }).some((d) => d.id === 'dlc-web');
    ok(found, 'discoverDlcExtensions finds dlc-web when allow-listed');
    const loadedRules = loadDlcRules({ cwd: tmp, extraDirs: [extensionsDir] });
    ok(Boolean(loadedRules.R_WEB_NEXT_APP_ROUTER), 'loadDlcRules merges R_WEB_NEXT_APP_ROUTER');
    const checks = await loadDlcGateChecks({ cwd: tmp, extraDirs: [extensionsDir] });
    ok(Array.isArray(checks) && checks.length >= 6, `loadDlcGateChecks returns >=6 handlers (got ${checks?.length})`);
    ok(
      checks.some((fn) => fn('const x = process.env.API_SECRET;', 'app/page.tsx', 1)),
      'loaded gate check catches API_SECRET'
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  console.log('dlc-web: all passed');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});


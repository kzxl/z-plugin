/**
 * Web (Next.js / Tailwind / Accessibility) Engineering DLC
 * @package @z-plugin/dlc-web
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  checkClientSecretLeak,
  checkMissingImgAlt,
  checkArbitraryTailwind,
  checkUseClientFetch,
  checkFocusOutlineRemoved,
  checkRawImgInNextApp
} from './linters/web-gate-checks.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const rulesPath = path.join(__dirname, 'rules', 'web-rules.json');
export const synonymsPath = path.join(__dirname, 'synonyms', 'web-synonyms.json');
export const conceptsPath = path.join(__dirname, 'synonyms', 'web-concepts.json');

export const rules = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
export const synonyms = JSON.parse(fs.readFileSync(synonymsPath, 'utf8'));
export const concepts = JSON.parse(fs.readFileSync(conceptsPath, 'utf8'));

export const gateChecks = {
  checkClientSecretLeak,
  checkMissingImgAlt,
  checkArbitraryTailwind,
  checkUseClientFetch,
  checkFocusOutlineRemoved,
  checkRawImgInNextApp
};

export function activateDlc(zruntime) {
  if (!zruntime) return false;
  if (zruntime.eventBus) {
    zruntime.eventBus.emit('dlc:activated', {
      id: 'dlc-web',
      version: '1.18.0',
      ruleCount: Object.keys(rules).length,
      synonymCount: Object.keys(synonyms).length
    });
  }
  return true;
}

export default {
  id: 'dlc-web',
  version: '1.18.0',
  rules,
  synonyms,
  concepts,
  gateChecks,
  activateDlc
};

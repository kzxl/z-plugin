/**
 * Application Security & Compliance Engineering DLC
 * @package @z-plugin/dlc-security
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  checkUnsafeDeserialization,
  checkTlsBypass,
  checkWeakCrypto,
  checkDynamicExec
} from './linters/security-gate-checks.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const rulesPath = path.join(__dirname, 'rules', 'security-rules.json');
export const synonymsPath = path.join(__dirname, 'synonyms', 'security-synonyms.json');
export const conceptsPath = path.join(__dirname, 'synonyms', 'security-concepts.json');

export const rules = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
export const synonyms = JSON.parse(fs.readFileSync(synonymsPath, 'utf8'));
export const concepts = JSON.parse(fs.readFileSync(conceptsPath, 'utf8'));

export const gateChecks = {
  checkUnsafeDeserialization,
  checkTlsBypass,
  checkWeakCrypto,
  checkDynamicExec
};

export function activateDlc(zruntime) {
  if (!zruntime) return false;
  if (zruntime.eventBus) {
    zruntime.eventBus.emit('dlc:activated', {
      id: 'dlc-security',
      version: '1.18.0',
      ruleCount: Object.keys(rules).length,
      synonymCount: Object.keys(synonyms).length
    });
  }
  return true;
}

export default {
  id: 'dlc-security',
  version: '1.18.0',
  rules,
  synonyms,
  concepts,
  gateChecks,
  activateDlc
};

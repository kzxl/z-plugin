/**
 * Desktop WinForms/WPF & DevExpress Engineering DLC
 * @package @z-plugin/dlc-desktop-devexpress
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  checkNoBindingSource,
  checkApplicationDoEvents,
  checkCrossThreadUiBypass
} from './linters/desktop-devexpress-checks.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const rulesPath = path.join(__dirname, 'rules', 'desktop-devexpress-rules.json');
export const synonymsPath = path.join(__dirname, 'synonyms', 'desktop-devexpress-synonyms.json');
export const conceptsPath = path.join(__dirname, 'synonyms', 'desktop-devexpress-concepts.json');

export const rules = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
export const synonyms = JSON.parse(fs.readFileSync(synonymsPath, 'utf8'));
export const concepts = JSON.parse(fs.readFileSync(conceptsPath, 'utf8'));

export const gateChecks = {
  checkNoBindingSource,
  checkApplicationDoEvents,
  checkCrossThreadUiBypass
};

export function activateDlc(zruntime) {
  if (!zruntime) return false;
  if (zruntime.eventBus) {
    zruntime.eventBus.emit('dlc:activated', {
      id: 'dlc-desktop-devexpress',
      version: '1.16.0',
      ruleCount: Object.keys(rules).length,
      synonymCount: Object.keys(synonyms).length
    });
  }
  return true;
}

export default {
  id: 'dlc-desktop-devexpress',
  version: '1.16.0',
  rules,
  synonyms,
  concepts,
  gateChecks,
  activateDlc
};

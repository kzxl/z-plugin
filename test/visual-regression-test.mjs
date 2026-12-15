#!/usr/bin/env node
import assert from 'node:assert/strict';
import { auditPreviewHtml, parseStyleRules, auditComputedStyleHints } from '../plugins/z-craft/scripts/lib/visual-regression.mjs';

const clean = auditPreviewHtml(`<!doctype html><html><body><h1>Orders</h1><p>Hello</p></body></html>`);
assert.equal(clean.findings.length, 0, 'clean preview has no findings');
assert.equal(clean.score, 100);

const multiH1 = auditPreviewHtml(`<html><body><h1>A</h1><h1>B</h1></body></html>`);
assert.ok(multiH1.findings.some((f) => f.id === 'VR-FOCAL-H1'), 'flags multiple H1');

const overflow = auditPreviewHtml(`<html><head><style>body { overflow: hidden }</style></head><body></body></html>`);
assert.ok(
  overflow.findings.some((f) => f.id === 'VR-OVERFLOW-ROOT' || f.id === 'VR-CSSOM-OVERFLOW-ROOT'),
  'flags root overflow hidden'
);

const rules = parseStyleRules('body { overflow: hidden } .hero { position: fixed } .banner { position: sticky } .promo { position: fixed } .x { position: fixed }');
assert.ok(rules.length >= 4, 'parses style rules');
const cssom = auditComputedStyleHints(`<html><head><style>${'body{overflow:hidden}.hero{position:fixed}.banner{position:sticky}.promo{position:fixed}.x{position:fixed}'}</style></head><body></body></html>`);
assert.ok(cssom.some((f) => f.id.startsWith('VR-CSSOM-')), 'cssom-lite emits findings');

console.log('visual-regression-test: ok');

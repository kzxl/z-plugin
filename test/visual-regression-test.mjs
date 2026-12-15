#!/usr/bin/env node
import assert from 'node:assert/strict';
import { auditPreviewHtml } from '../plugins/z-craft/scripts/lib/visual-regression.mjs';

const clean = auditPreviewHtml(`<!doctype html><html><body><h1>Orders</h1><p>Hello</p></body></html>`);
assert.equal(clean.findings.length, 0, 'clean preview has no findings');
assert.equal(clean.score, 100);

const multiH1 = auditPreviewHtml(`<html><body><h1>A</h1><h1>B</h1></body></html>`);
assert.ok(multiH1.findings.some((f) => f.id === 'VR-FOCAL-H1'), 'flags multiple H1');

const overflow = auditPreviewHtml(`<html><head><style>body { overflow: hidden }</style></head><body></body></html>`);
assert.ok(overflow.findings.some((f) => f.id === 'VR-OVERFLOW-ROOT'), 'flags root overflow hidden');

console.log('visual-regression-test: ok');

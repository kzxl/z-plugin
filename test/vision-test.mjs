#!/usr/bin/env node
// TDD & Integration Test Suite for plugins/z-vision
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

let passed = 0;
function ok(cond, msg) {
  assert.ok(cond, msg);
  console.log('  ok  ', msg);
  passed++;
}

// The GUI section drives real windows. It runs on a private Windows desktop, because on the visible one a
// covering window, a mouse movement or an Esc press by the person at the computer changes the result.
//   ZVISION_TEST_VISIBLE=1  run on the current desktop instead (debugging; keep hands off mouse and keyboard)
//   ZVISION_TEST_DESKTOP    set by this file for the child process: name of its private desktop
let guiSkipReason = process.env.ZVISION_SKIP_GUI === '1' ? 'ZVISION_SKIP_GUI=1' : '';
const privateDesktop = process.env.ZVISION_TEST_DESKTOP || '';
if (process.platform === 'win32' && !guiSkipReason && !privateDesktop && process.env.ZVISION_TEST_VISIBLE !== '1') {
  const { findCsc } = await import('../plugins/z-vision/scripts/lib/native-builder.mjs');
  const EXIT_DESKTOP_UNAVAILABLE = 90;
  const csc = findCsc();
  if (!csc) {
    guiSkipReason = 'stock csc.exe not found, cannot build the private desktop launcher';
  } else {
    const launcherDir = fs.mkdtempSync(path.join(os.tmpdir(), 'z-vision-desktop-'));
    let exitCode;
    try {
      const launcher = path.join(launcherDir, 'launcher.exe');
      const build = spawnSync(csc, ['/nologo', `/out:${launcher}`, path.join(__dirname, 'helpers', 'PrivateDesktopLauncher.cs')], { encoding: 'utf8' });
      assert.equal(build.status, 0, `Private desktop launcher failed to compile: ${build.stdout}${build.stderr}`);
      const name = `ZVisionTest-${process.pid}`;
      const run = spawnSync(launcher, [name, process.execPath, fileURLToPath(import.meta.url)], {
        stdio: 'inherit',
        env: { ...process.env, ZVISION_TEST_DESKTOP: name }
      });
      if (run.error) throw run.error;
      exitCode = run.status ?? 1;
    } finally {
      fs.rmSync(launcherDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
    if (exitCode !== EXIT_DESKTOP_UNAVAILABLE) process.exit(exitCode);
    guiSkipReason = 'Windows refused to create a private desktop in this session';
  }
}

console.log('z-vision: TDD safety policy, vision engine, MCP & native verification\n');

// ---------------------------------------------------------------------------
// 1. Safety Policy Unit Tests (Cross-Platform)
// ---------------------------------------------------------------------------
const {
  classifyProcessTier,
  checkActionSafety,
  ObservationStore,
  mapPixelToScreen,
  mapCoordsToScreen,
  validatePlanSteps,
  validateParallelLanes
} = await import('../plugins/z-vision/scripts/lib/safety-policy.mjs');

ok(classifyProcessTier('WindowsTerminal.exe') === 'click-only', 'WindowsTerminal classified as click-only');
ok(classifyProcessTier('pwsh') === 'click-only', 'pwsh classified as click-only');
ok(classifyProcessTier('Code.exe') === 'click-only', 'VS Code classified as click-only');
ok(classifyProcessTier('consent.exe') === 'blocked', 'UAC consent.exe classified as blocked');
ok(classifyProcessTier('CredentialUIBroker.exe') === 'blocked', 'CredentialUIBroker classified as blocked');
ok(classifyProcessTier('notepad.exe') === 'full', 'notepad.exe classified as full');

// Terminal click-only fence
{
  const clickRes = checkActionSafety({
    action: 'click',
    processName: 'WindowsTerminal.exe',
    targetNode: { name: 'Settings', role: 'Button' },
    reason: 'Open settings tab'
  });
  ok(clickRes.allowed === true, 'click allowed on click-only terminal');

  const typeRes = checkActionSafety({
    action: 'type',
    processName: 'WindowsTerminal.exe',
    text: 'rm -rf /',
    reason: 'Run command'
  });
  ok(typeRes.allowed === false && typeRes.code === 'restricted_process', 'type blocked on click-only terminal');

  const clearTypeRes = checkActionSafety({
    action: 'clear_and_type',
    processName: 'WindowsTerminal.exe',
    text: 'whoami',
    reason: 'Clear and type'
  });
  ok(clearTypeRes.allowed === false && clearTypeRes.code === 'restricted_process', 'clear_and_type blocked on click-only terminal');

  const keyOverride = checkActionSafety({
    action: 'key',
    processName: 'Code.exe',
    keys: 'ctrl+s',
    allowRestricted: true,
    reason: 'Explicitly authorized shortcut'
  });
  ok(keyOverride.allowed === true, 'allowRestricted overrides click-only fence when explicitly set');
}

// Blocked process fence
{
  const uacRes = checkActionSafety({
    action: 'click',
    processName: 'consent.exe',
    targetNode: { name: 'Yes' },
    reason: 'Approve UAC'
  });
  ok(uacRes.allowed === false && uacRes.code === 'blocked_process', 'UAC/credential process blocks all input');
}

// EN & VI sensitive label detection
{
  const delRes = checkActionSafety({
    action: 'click',
    processName: 'erp.exe',
    targetNode: { name: 'Delete Invoice', role: 'Button' },
    reason: 'Click delete'
  });
  ok(delRes.allowed === false && delRes.code === 'confirmation_required', 'English sensitive label requires confirmation');

  const viPayRes = checkActionSafety({
    action: 'click',
    processName: 'erp.exe',
    targetNode: { name: 'Thanh toán ngay', role: 'Button' },
    reason: 'Click pay'
  });
  ok(viPayRes.allowed === false && viPayRes.code === 'confirmation_required', 'Vietnamese sensitive label requires confirmation');

  const viConfirmed = checkActionSafety({
    action: 'click',
    processName: 'erp.exe',
    targetNode: { name: 'Xóa dòng', role: 'Button' },
    confirmSensitive: true,
    reason: 'User explicitly approved row deletion'
  });
  ok(viConfirmed.allowed === true, 'Sensitive action allowed with confirmSensitive=true and reason');
}

// Dangerous hotkeys
{
  const altF4 = checkActionSafety({
    action: 'key',
    processName: 'notepad.exe',
    keys: 'Alt+F4',
    reason: 'Close window'
  });
  ok(altF4.allowed === false && altF4.code === 'confirmation_required', 'Alt+F4 blocked without confirmSensitive');

  const winR = checkActionSafety({
    action: 'key',
    processName: 'explorer.exe',
    keys: 'win+r',
    reason: 'Open run dialog'
  });
  ok(winR.allowed === false && winR.code === 'confirmation_required', 'Win+R blocked without confirmSensitive');

  const closeBlocked = checkActionSafety({
    action: 'close_window',
    processName: 'notepad.exe',
    reason: 'Close window'
  });
  ok(closeBlocked.allowed === false && closeBlocked.code === 'confirmation_required', 'close_window blocked without confirmSensitive');

  const closeAllowed = checkActionSafety({
    action: 'close_window',
    processName: 'notepad.exe',
    confirmSensitive: true,
    reason: 'User confirmed closing notepad'
  });
  ok(closeAllowed.allowed === true, 'close_window allowed with confirmSensitive=true and reason');

  const dlgTerminalBlocked = checkActionSafety({
    action: 'file_dialog',
    processName: 'pwsh.exe',
    reason: 'Fill dialog'
  });
  ok(dlgTerminalBlocked.allowed === false && dlgTerminalBlocked.code === 'restricted_process', 'file_dialog blocked on click-only terminal');

  const dlgNormalAllowed = checkActionSafety({
    action: 'file_dialog',
    processName: 'notepad.exe',
    reason: 'Fill file dialog'
  });
  ok(dlgNormalAllowed.allowed === true, 'file_dialog allowed on normal app');
}

// ObservationStore one-use, stop invalidation, and window drift
{
  const store = new ObservationStore({ driftTolerancePx: 4 });
  const obs1 = store.create({
    hwnd: 1001,
    process: 'notepad.exe',
    bounds: { x: 100, y: 200, w: 800, h: 600 },
    imageSize: { w: 400, h: 300 },
    nodes: [{ i: 0, role: 'Button', name: 'OK', cx: 200, cy: 250 }],
    dhash: '0000000000000000'
  });
  ok(typeof obs1.observationId === 'string' && obs1.observationId.length > 6, 'ObservationStore issues observationId');

  // Map screenshot pixel (200, 150) on 400x300 scaled image -> 800x600 window at (100, 200) => (500, 500)
  const pt = mapPixelToScreen(obs1, 200, 150);
  ok(pt.x === 500 && pt.y === 500, `mapPixelToScreen scales DPI/downscaled image accurately (${pt.x},${pt.y})`);

  // coord_space tests: screen, window, client, image
  const obsSpaces = store.create({
    hwnd: 1002,
    process: 'mspaint.exe',
    bounds: { x: 100, y: 200, w: 800, h: 600 },
    clientBounds: { x: 110, y: 340, w: 780, h: 450 },
    imageSize: { w: 400, h: 300 },
    nodes: [],
    dhash: '0000000000000000'
  });
  const pScreen = mapCoordsToScreen(obsSpaces, 500, 400, 'screen');
  ok(pScreen.x === 500 && pScreen.y === 400, 'coord_space=screen preserves physical pixels');
  const pWin = mapCoordsToScreen(obsSpaces, 50, 60, 'window');
  ok(pWin.x === 150 && pWin.y === 260, 'coord_space=window offsets by visible bounds');
  const pClient = mapCoordsToScreen(obsSpaces, 20, 30, 'client');
  ok(pClient.x === 130 && pClient.y === 370, 'coord_space=client offsets by client_bounds');
  const pImg = mapCoordsToScreen(obsSpaces, 200, 150, 'image');
  ok(pImg.x === 500 && pImg.y === 500, 'coord_space=image scales from imageSize to bounds');

  // Wrong hwnd fails
  assert.throws(
    () => store.consume(obs1.observationId, 9999, { x: 100, y: 200, w: 800, h: 600 }),
    (err) => err.code === 'stale_observation',
    'consume rejects mismatched hwnd'
  );

  // Moved window beyond tolerance fails
  assert.throws(
    () => store.consume(obs1.observationId, 1001, { x: 150, y: 200, w: 800, h: 600 }),
    (err) => err.code === 'stale_observation',
    'consume rejects drifted window bounds'
  );

  // Valid consume succeeds once, second consume fails
  const consumed = store.consume(obs1.observationId, 1001, { x: 102, y: 200, w: 800, h: 600 });
  ok(consumed.hwnd === 1001, 'consume succeeds within drift tolerance');
  assert.throws(
    () => store.consume(obs1.observationId, 1001, { x: 102, y: 200, w: 800, h: 600 }),
    (err) => err.code === 'stale_observation',
    'consume rejects replay of already-used observationId'
  );

  // Stop invalidates prior observations
  const obs2 = store.create({
    hwnd: 1001,
    process: 'notepad.exe',
    bounds: { x: 100, y: 200, w: 800, h: 600 },
    imageSize: { w: 800, h: 600 },
    nodes: [],
    dhash: '0000000000000000'
  });
  store.invalidateAll();
  assert.throws(
    () => store.consume(obs2.observationId, 1001, { x: 100, y: 200, w: 800, h: 600 }),
    (err) => err.code === 'stale_observation',
    'invalidateAll invalidates unconsumed observations after Stop'
  );
}

// Batch plan pre-validation
{
  const badPlan = validatePlanSteps([], { processName: 'notepad.exe' });
  ok(badPlan.valid === false, 'Empty plan rejected');

  const unsafePlan = validatePlanSteps(
    [
      { action: 'click', index: 0, reason: 'Focus box' },
      { action: 'type', text: 'echo pwned', reason: 'Type into terminal' }
    ],
    { processName: 'pwsh.exe' }
  );
  ok(unsafePlan.valid === false && unsafePlan.stepIndex === 1 && unsafePlan.code === 'restricted_process', 'Plan pre-validation rejects unsafe step before any execution');

  const goodPlan = validatePlanSteps(
    [
      { action: 'click', index: 0, reason: 'Focus input' },
      { action: 'type', text: 'hello', reason: 'Enter query' },
      { action: 'clear_and_type', text: 'world', reason: 'Replace query' },
      { action: 'expand', index: 1, reason: 'Expand node' },
      { action: 'select_item', index: 2, value: 'Beta', reason: 'Select option' },
      { action: 'set_range', index: 3, value: '50', reason: 'Set slider' },
      { action: 'snap_window', snap: 'left', reason: 'Snap window' },
      { action: 'hover', x: 100, y: 100, duration_ms: 50, reason: 'Hover target' },
      { action: 'modifier_drag', from: [10, 10], to: [40, 40], modifiers: 'shift', reason: 'Shift drag' },
      { action: 'wait_window', filter: 'Open', timeout_ms: 2000 },
      { action: 'wait_ocr', text: 'Total', timeout_ms: 1000 },
      { action: 'wait_pixel_color', x: 10, y: 10, target_rgb: [255, 255, 255], timeout_ms: 1000 },
      { action: 'wait_template', template_path: 'C:\\temp\\tpl.png', timeout_ms: 1000 },
      { action: 'file_dialog', file_path: 'C:\\temp\\a.png', confirm: true, reason: 'Choose file' },
      { action: 'refresh_uia' },
      { action: 'wait_control', name: 'OK' },
      { action: 'batch_strokes', strokes: [[[10, 10], [20, 20]]], reason: 'Draw batch' },
      { action: 'draw_shape', shape: 'bezier', points: [[10, 10], [30, 50], [60, 10]], reason: 'Draw curve' },
      { action: 'wait_settle', timeout_ms: 1000 }
    ],
    { processName: 'notepad.exe' }
  );
  ok(goodPlan.valid === true, 'Valid plan with Phase 1 + upgraded primitives passes pre-validation');

  const largePlan = validatePlanSteps(
    new Array(150).fill({ action: 'drag', from: [10, 10], to: [20, 20], reason: 'stroke' }),
    { processName: 'mspaint.exe' }
  );
  ok(largePlan.valid === true, 'Plan up to 200 steps passes pre-validation');

  const overPlan = validatePlanSteps(
    new Array(201).fill({ action: 'sleep', ms: 10 }),
    { processName: 'mspaint.exe' }
  );
  ok(overPlan.valid === false, 'Plan >200 steps rejected');

  // Phase 3 recursive branch & assertion validation + macro renderer unit tests
  const unsafeNestedThen = validatePlanSteps(
    [
      {
        action: 'if_control',
        name: 'OK',
        then_steps: [{ action: 'type', text: 'rm -rf', reason: 'nested unsafe' }]
      }
    ],
    { processName: 'pwsh.exe' }
  );
  ok(unsafeNestedThen.valid === false && unsafeNestedThen.code === 'restricted_process', 'Recursive validatePlanSteps blocks unsafe step inside if_control.then_steps');

  const unsafeNestedElse = validatePlanSteps(
    [
      {
        action: 'if_pixel',
        x: 10,
        y: 10,
        target_rgb: [255, 255, 255],
        then_steps: [{ action: 'sleep', ms: 10 }],
        else_steps: [{ action: 'close_window', reason: 'close unconfirmed' }]
      }
    ],
    { processName: 'notepad.exe' }
  );
  ok(unsafeNestedElse.valid === false && unsafeNestedElse.code === 'confirmation_required', 'Recursive validatePlanSteps enforces confirmation_required inside else_steps');

  const validP3Plan = validatePlanSteps(
    [
      { action: 'assert_control', name: 'OpenDlg' },
      { action: 'assert_ocr', text: 'Ready' },
      { action: 'assert_pixel', x: 10, y: 10, target_rgb: [255, 255, 255] },
      { action: 'if_ocr', text: 'Save', then_steps: [{ action: 'click', name: 'Save', reason: 'Save' }], else_steps: [{ action: 'sleep', ms: 10 }] }
    ],
    { processName: 'notepad.exe' }
  );
  ok(validP3Plan.valid === true, 'Valid Phase 3 conditional & assertion plan passes pre-validation');

  const { sanitizeMacroName, renderMacroSteps } = await import('../plugins/z-vision/scripts/lib/macro-store.mjs');
  const rendered = renderMacroSteps(
    [
      { action: 'click', x: '{{tx}}', y: 20, reason: 'Click {{label}}' },
      { action: 'type', text: 'Order #{{order_id}} - {{note}}', reason: 'Fill' }
    ],
    { tx: 150, label: 'Submit', order_id: 42 },
    { note: 'default_note' }
  );
  ok(rendered[0].x === 150 && typeof rendered[0].x === 'number' && rendered[0].reason === 'Click Submit' && rendered[1].text === 'Order #42 - default_note', 'renderMacroSteps substitutes typed placeholders and defaults cleanly');
  let badVarCode = '';
  try { renderMacroSteps([{ action: 'type', text: '{{missing_var}}' }], {}, {}); } catch (e) { badVarCode = e.code; }
  ok(badVarCode === 'missing_macro_var', 'renderMacroSteps rejects missing variable cleanly');
  let badMacroName = '';
  try { sanitizeMacroName('../escape'); } catch (e) { badMacroName = e.code; }
  ok(badMacroName === 'invalid_macro_name', 'sanitizeMacroName rejects path-traversal macro names');
}

// Parallel lanes pre-validation
{
  const emptyLanes = validateParallelLanes([], { processName: 'mspaint.exe' });
  ok(emptyLanes.valid === false, 'Empty parallel lanes rejected');

  const tooMany = validateParallelLanes(new Array(9).fill({ id: 'L', steps: [{ action: 'click', x: 10, y: 10, reason: 'p' }] }), { processName: 'mspaint.exe' });
  ok(tooMany.valid === false, 'Parallel >8 lanes rejected');

  const unsafeLane = validateParallelLanes([
    { id: 'lane1', steps: [{ action: 'click', x: 10, y: 10, reason: 'ok' }] },
    { id: 'lane2', steps: [{ action: 'type', text: 'rm -rf', reason: 'bad' }] }
  ], { processName: 'pwsh.exe' });
  ok(unsafeLane.valid === false && unsafeLane.code === 'restricted_process', 'Parallel pre-validation blocks unsafe lane before execution');

  const validLanes = validateParallelLanes([
    { id: 'sky', steps: [{ action: 'drag', from: [10, 10], to: [100, 10], reason: 'stroke' }] },
    { id: 'field', steps: [{ action: 'drag', from: [10, 50], to: [100, 50], reason: 'stroke' }] }
  ], { processName: 'mspaint.exe' });
  ok(validLanes.valid === true, 'Valid multi-lane parallel plan passes pre-validation');
}

// ---------------------------------------------------------------------------
// 2. Vision Engine Unit Tests (Mock Host Transport)
// ---------------------------------------------------------------------------
const {
  createVisionEngine,
  hammingDistanceHex,
  formatCompactNodes
} = await import('../plugins/z-vision/scripts/lib/vision-engine.mjs');

ok(hammingDistanceHex('0000000000000000', '000000000000000f') === 4, 'hammingDistanceHex counts bit diffs');

{
  const formatted = formatCompactNodes([
    { i: 0, role: 'Button', name: 'Save', aid: 'btnSave', rect: [10, 20, 80, 30], cx: 50, cy: 35, enabled: true, offscreen: false, patterns: ['Invoke'] }
  ]);
  ok(formatted.includes('[0] Button "Save"') && formatted.includes('aid=btnSave') && formatted.includes('[Invoke]'), 'formatCompactNodes produces compact one-line UIA summary');
}

{
  const calls = [];
  let frameSeq = 0;
  const mockBounds = { x: 0, y: 0, w: 1000, h: 700 };
  const mockNodes = [
    { i: 0, role: 'Edit', name: 'Search', aid: 'txtSearch', rect: [20, 20, 200, 30], cx: 120, cy: 35, enabled: true, offscreen: false, patterns: ['Value'] },
    { i: 1, role: 'Button', name: 'Duplicate', aid: 'btnDup1', rect: [230, 20, 60, 30], cx: 260, cy: 35, enabled: true, offscreen: false, patterns: ['Invoke'] },
    { i: 2, role: 'Button', name: 'Duplicate', aid: 'btnDup2', rect: [300, 20, 60, 30], cx: 330, cy: 35, enabled: true, offscreen: false, patterns: ['Invoke'] },
    { i: 3, role: 'Button', name: 'Apply', aid: 'btnApply', rect: [370, 20, 60, 30], cx: 400, cy: 35, enabled: true, offscreen: false, patterns: ['Invoke'] },
    { i: 4, role: 'Text', name: 'Ready', aid: 'lblReady', rect: [20, 60, 100, 20], cx: 70, cy: 70, enabled: true, offscreen: false, patterns: [] }
  ];

  const mockClient = {
    async request(cmd, params = {}) {
      calls.push({ cmd, params });
      if (cmd === 'status') {
        return { platform: 'win32', emergency_stopped: false, winrt_ocr_available: true, monitors: [{ device: 'DISPLAY1', bounds: [0, 0, 1920, 1080], dpi: 96 }] };
      }
      if (cmd === 'windows') {
        return { windows: [{ hwnd: 4242, pid: 100, process: 'demo.exe', title: 'Demo App', bounds: mockBounds, foreground: true }] };
      }
      if (cmd === 'window_info') {
        return { hwnd: 4242, pid: 100, process: 'demo.exe', title: 'Demo App', bounds: mockBounds };
      }
      if (cmd === 'observe') {
        frameSeq++;
        const downscale = params.with_image !== false && (params.max_width || 1280) < 1000;
        return {
          hwnd: params.hwnd,
          process: 'demo.exe',
          title: 'Demo App',
          bounds: mockBounds,
          client_bounds: { x: 8, y: 40, w: 984, h: 652 },
          image_size: downscale ? { w: 500, h: 350 } : { w: 1000, h: 700 },
          dhash: frameSeq <= 2 ? 'aaaaaaaaaaaaaaaa' : 'ffffffffffffffff',
          nodes: mockNodes,
          image_base64: params.with_image === false ? null : Buffer.from('fakejpeg').toString('base64'),
          image_mime: params.with_image === false ? null : 'image/jpeg'
        };
      }
      if (cmd === 'parallel') {
        return {
          mode: params.mode || 'virtual',
          lanes: (params.lanes || []).map((l) => ({ id: l.id, ok: true, completed_steps: l.steps.length }))
        };
      }
      if (cmd === 'act') {
        if (params.action === 'type' && params.text === '__FAIL__') {
          const err = new Error('Simulated input error');
          err.code = 'input_failed';
          throw err;
        }
        return { executed: true, action: params.action };
      }
      if (cmd === 'stop') {
        return { emergency_stopped: params.action !== 'reset', released_keys: 1 };
      }
      throw new Error(`Unexpected mock cmd: ${cmd}`);
    }
  };

  const engine = createVisionEngine({ client: mockClient });

  // First observe attaches image (simulate max_width=500 downscale)
  const o1 = await engine.observe({ hwnd: 4242, with_image: 'auto', max_width: 500 });
  ok(Boolean(o1.image_base64) && o1.image_suppressed === false && o1.image_size.w === 500, 'First observe(with_image=auto) attaches scaled screenshot');

  // Second observe with identical dhash + >=5 UIA nodes suppresses redundant image AND keeps image_size unscaled (=bounds)
  const o2 = await engine.observe({ hwnd: 4242, with_image: 'auto', max_width: 500 });
  ok(o2.image_base64 === null && o2.image_suppressed === true && o2.dhash_distance === 0, 'Unchanged dHash with UIA nodes suppresses duplicate screenshot to save tokens');
  ok(o2.image_size.w === 1000 && o2.image_size.h === 700, 'Suppressed auto-image resets image_size to window bounds (no phantom scaling)');

  // Ambiguous name selector refused before consuming observation
  await assert.rejects(
    () => engine.act({ hwnd: 4242, observation_id: o2.observation_id, action: 'click', name: 'Duplicate', reason: 'Test ambiguity' }),
    (err) => err.code === 'ambiguous_target',
    'Ambiguous exact name selector refuses safely'
  );

  // Unconsumed o2 should still work with unique index
  const actOk = await engine.act({
    hwnd: 4242,
    observation_id: o2.observation_id,
    action: 'click',
    index: 3,
    reason: 'Click Apply',
    observe_after: true
  });
  ok(actOk.ok === true && Boolean(actOk.observation), 'act executes by UIA index and returns fresh observation when observe_after=true');

  // Plan stops on first failure and returns fresh observation
  const o3 = await engine.observe({ hwnd: 4242, with_image: false });
  const planRes = await engine.plan({
    hwnd: 4242,
    observation_id: o3.observation_id,
    steps: [
      { action: 'click', index: 0, reason: 'Focus search' },
      { action: 'type', text: '__FAIL__', reason: 'Trigger simulated error' },
      { action: 'click', index: 3, reason: 'Should not run' }
    ]
  });
  ok(planRes.ok === false && planRes.completed_steps === 1 && planRes.failed_step === 1 && Boolean(planRes.observation), 'plan stops on first failure and returns post-failure observation');

  // Parallel lanes execution (mock)
  const o4 = await engine.observe({ hwnd: 4242, with_image: false });
  const parRes = await engine.parallel({
    hwnd: 4242,
    observation_id: o4.observation_id,
    mode: 'virtual',
    coord_space: 'screen',
    lanes: [
      { id: 'arrow1', steps: [{ action: 'drag', from: [100, 100], to: [300, 100], reason: 'lane 1' }] },
      { id: 'arrow2', steps: [{ action: 'drag', from: [100, 200], to: [300, 200], reason: 'lane 2' }] }
    ]
  });
  ok(parRes.ok === true && parRes.lanes.length === 2 && Boolean(parRes.observation), 'parallel executes multi-lane virtual strokes and returns fresh observation');

  // Click delivery: a virtual click the host did not verify must not look like plain success
  const obsUnreported = await engine.observe({ hwnd: 4242, with_image: false });
  const unreported = await engine.act({ hwnd: 4242, observation_id: obsUnreported.observation_id, action: 'click', mode: 'virtual', index: 3, reason: 'Click Apply' });
  ok(unreported.delivery === 'unverified' && /^delivery_unreported: /.test(unreported.warning), 'Virtual click is unverified when the host reports no delivery');
  const obsPhysical = await engine.observe({ hwnd: 4242, with_image: false });
  const physicalClick = await engine.act({ hwnd: 4242, observation_id: obsPhysical.observation_id, action: 'click', mode: 'physical', index: 3, reason: 'Click Apply' });
  ok(physicalClick.delivery === undefined && physicalClick.warning === undefined, 'Physical click carries no delivery field');

  const warnEngine = createVisionEngine({
    client: {
      async request(cmd, params = {}) {
        if (cmd === 'plan_batch') return { ok: true, completed_steps: params.steps.length, warnings: [{ step: 1, message: 'target_occluded: test' }] };
        return mockClient.request(cmd, params);
      }
    }
  });
  const obsWarn = await warnEngine.observe({ hwnd: 4242, with_image: false });
  const warnPlan = await warnEngine.plan({
    hwnd: 4242,
    observation_id: obsWarn.observation_id,
    mode: 'virtual',
    steps: [
      { action: 'refresh_uia' },
      { action: 'sleep', ms: 1 },
      { action: 'click', index: 3, reason: 'Click Apply' }
    ]
  });
  ok(warnPlan.ok === true && warnPlan.warnings?.length === 1 && warnPlan.warnings[0].step === 2, 'plan maps batch warnings to the step index of the whole plan');

  // Single-RPC plan_batch + refresh_uia mock test
  const batchCalls = [];
  const batchEngine = createVisionEngine({
    client: {
      async request(cmd, params = {}) {
        batchCalls.push({ cmd, params });
        if (cmd === 'window_info') return { hwnd: 4242, bounds: mockBounds };
        if (cmd === 'observe') {
          return {
            hwnd: 4242,
            process: 'demo.exe',
            title: 'Demo App',
            bounds: mockBounds,
            image_size: { w: 1000, h: 700 },
            dhash: '0000000000000000',
            nodes: mockNodes,
            image_base64: null
          };
        }
        if (cmd === 'plan_batch') {
          return { ok: true, completed_steps: params.steps.length };
        }
        throw new Error(`Unexpected cmd: ${cmd}`);
      }
    }
  });
  const obBatch = await batchEngine.observe({ hwnd: 4242, with_image: false });
  batchCalls.length = 0;
  const batchRes = await batchEngine.plan({
    hwnd: 4242,
    observation_id: obBatch.observation_id,
    speed: 'fast',
    with_uia: 'off',
    steps: [
      { action: 'click', index: 3, reason: 'Click Apply' },
      { action: 'batch_strokes', strokes: [[[10, 10], [50, 50]], [[60, 10], [90, 50]]], reason: 'Draw 2 strokes' },
      { action: 'sleep', ms: 10 },
      { action: 'refresh_uia' },
      { action: 'clear_and_type', index: 0, text: 'updated', reason: 'Set search' }
    ]
  });
  const rpcNames = batchCalls.map((c) => c.cmd);
  const batchRpcCount = rpcNames.filter((n) => n === 'plan_batch').length;
  ok(batchRes.ok === true && batchRes.completed_steps === 5 && batchRpcCount === 2, `plan_batch batches contiguous native steps around refresh_uia (${rpcNames.join(' -> ')})`);

  // Step-level retry & non-retryable stop guard unit test
  let retryAttempt = 0;
  const retryEngine = createVisionEngine({
    audit: false,
    client: {
      async request(cmd) {
        if (cmd === 'observe') return { hwnd: 5050, process: 'app.exe', title: 'RetryApp', bounds: { x: 0, y: 0, w: 600, h: 400 }, image_size: { w: 600, h: 400 }, dhash: '0000000000000001', nodes: [{ i: 0, role: 'Button', name: 'Go', cx: 50, cy: 50 }] };
        if (cmd === 'window_info') return { hwnd: 5050, bounds: { x: 0, y: 0, w: 600, h: 400 } };
        if (cmd === 'plan_batch') {
          retryAttempt++;
          if (retryAttempt === 1) return { ok: false, completed_steps: 0, error: { code: 'step_failed', message: 'Transient UI lag' } };
          if (retryAttempt === 2) return { ok: true, completed_steps: 1 };
          return { ok: false, completed_steps: 0, error: { code: 'emergency_stopped', message: 'Esc halted' } };
        }
        throw new Error(`Unexpected cmd: ${cmd}`);
      }
    }
  });
  const obsRetry1 = await retryEngine.observe({ hwnd: 5050, with_image: false });
  const retryPass = await retryEngine.plan({
    hwnd: 5050,
    observation_id: obsRetry1.observation_id,
    observe_after: false,
    steps: [{ action: 'click', index: 0, retry: 2, backoff_ms: 50, reason: 'Retry transient fail' }]
  });
  ok(retryPass.ok === true && retryPass.retries_used === 1, `Step-level retry recovered after transient failure (retries_used=${retryPass.retries_used})`);

  const obsRetry2 = await retryEngine.observe({ hwnd: 5050, with_image: false });
  const retryStop = await retryEngine.plan({
    hwnd: 5050,
    observation_id: obsRetry2.observation_id,
    observe_after: false,
    steps: [{ action: 'click', index: 0, retry: 3, backoff_ms: 50, reason: 'Must not retry on emergency_stopped' }]
  });
  ok(retryStop.ok === false && retryStop.error?.code === 'emergency_stopped' && retryStop.retries_used === 0, 'Non-retryable emergency_stopped bypasses step retry loop');
}

// ---------------------------------------------------------------------------
// 3. MCP Server JSON-RPC Stdio Smoke Test
// ---------------------------------------------------------------------------
{
  const mcpPath = path.join(root, 'plugins', 'z-vision', 'scripts', 'mcp-server.mjs');
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'z-vision-mcp-smoke-'));
  const child = spawn(process.execPath, [mcpPath], {
    cwd: root,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, ZVISION_DATA_DIR: tmpData }
  });

  let buf = '';
  const pending = new Map();
  let nextId = 1;
  child.stdout.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    const lines = buf.split('\n');
    buf = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      if (msg.id != null && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    }
  });

  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => reject(new Error(`MCP timeout: ${method}`)), 25000);
    pending.set(id, (msg) => {
      clearTimeout(timer);
      resolve(msg);
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });

  try {
    const init = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'vision-test', version: '1.0' } });
    ok(init.result?.serverInfo?.name === 'z-vision', 'MCP initialize returns serverInfo.name=z-vision');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

    const list = await rpc('tools/list', {});
    const toolNames = (list.result?.tools || []).map((t) => t.name);
    for (const expected of ['zvision_status', 'zvision_windows', 'zvision_observe', 'zvision_act', 'zvision_plan', 'zvision_parallel', 'zvision_ocr', 'zvision_analyze', 'zvision_stop']) {
      ok(toolNames.includes(expected), `MCP tools/list exposes ${expected}`);
    }
    const schemaTokens = Math.round(JSON.stringify(list.result?.tools || []).length / 4);
    ok(schemaTokens < 2500, `MCP tool schema stays token-efficient (~${schemaTokens} tokens)`);
    const stopTool = (list.result?.tools || []).find((t) => t.name === 'zvision_stop');
    const stopActions = stopTool?.inputSchema?.properties?.action?.enum || [];
    ok(['lock', 'unlock', 'status_text'].every((a) => stopActions.includes(a)), 'MCP zvision_stop exposes standalone lock/unlock/status_text controls');

    const bad = await rpc('tools/call', { name: 'zvision_nonexistent', arguments: {} });
    ok(bad.result?.isError === true, 'MCP unknown tool returns isError=true');
  } finally {
    child.kill();
    fs.rmSync(tmpData, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// 4. Real Windows Native Compilation + Read-Only Observe / OCR / Stop Verification
// ---------------------------------------------------------------------------
if (process.platform === 'win32') {
  const { ensureNativeHost } = await import('../plugins/z-vision/scripts/lib/native-builder.mjs');
  const { createHostClient } = await import('../plugins/z-vision/scripts/lib/host-client.mjs');

  const tmpNativeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'z-vision-native-test-'));
  let client = null;
  let probeFormProc = null;
  let priorClipRestore = null;
  let engine = null;
  try {
    const buildInfo = ensureNativeHost({ dataDir: tmpNativeDir, force: true });
    ok(fs.existsSync(buildInfo.exePath), `Stock csc.exe compiled native host: ${path.basename(buildInfo.exePath)} (winrtOcr=${buildInfo.winrtOcr})`);

    client = createHostClient({ dataDir: tmpNativeDir });
    engine = createVisionEngine({ client, dataDir: tmpNativeDir });

    const st = await engine.status();
    ok(Array.isArray(st.monitors) && st.monitors.length >= 1, `Native status detected ${st.monitors.length} monitor(s)`);
    ok(st.emergency_stopped === false, 'Native status reports emergency_stopped=false initially');
    ok(st.virtual_mouse === true, 'Native status reports virtual_mouse=true');
    ok(typeof st.pen_injection_available === 'boolean', `Native status reports pen_injection_available=${st.pen_injection_available}`);
    ok(st.region_lock && st.region_lock.active === false, 'Native status reports region_lock.active=false initially');

    if (guiSkipReason) {
      console.log(`  skip  Interactive WinForms desktop probe (${guiSkipReason})`);
    } else {
    if (privateDesktop) ok(st.desktop === privateDesktop, `GUI section runs on private desktop ${st.desktop}`);
    // Always spawn an isolated WinForms probe window in this desktop for safe virtual click + parallel + Phase 1/2 tests
    const markerTplPath = path.join(tmpNativeDir, 'marker-tpl.png');
    const escapedMarkerPath = markerTplPath.replace(/'/g, "''");
    const psScript = [
      'Add-Type -AssemblyName System.Windows.Forms',
      'Add-Type -AssemblyName System.Drawing',
      '$f = New-Object System.Windows.Forms.Form',
      "$f.Text = 'ZVisionProbeWindow'",
      '$f.Width = 520; $f.Height = 360',
      "$f.StartPosition = 'Manual'; $f.Location = New-Object System.Drawing.Point(40, 40)",
      '$f.BackColor = [System.Drawing.Color]::White',
      '$lbl = New-Object System.Windows.Forms.Label',
      "$lbl.Text = 'ZVision Probe Ready 2026'",
      "$lbl.Font = New-Object System.Drawing.Font('Segoe UI', 14)",
      '$lbl.SetBounds(20, 20, 360, 40)',
      '$btn = New-Object System.Windows.Forms.Button',
      "$btn.Text = 'ApplyProbe'",
      "$btn.Name = 'btnApplyProbe'",
      '$btn.SetBounds(20, 80, 140, 40)',
      '$script:clicks = 0',
      "$btn.Add_Click({ $script:clicks++; $lbl.Text = if ($script:clicks -eq 1) { 'CLICKED_VIRTUAL' } else { 'CLICKED_VIRTUAL_' + $script:clicks } })",
      '$cmb = New-Object System.Windows.Forms.ComboBox',
      "$cmb.Name = 'cmbMode'",
      "$cmb.DropDownStyle = 'DropDownList'",
      "[void]$cmb.Items.AddRange(@('Alpha','Beta','Gamma'))",
      '$cmb.SelectedIndex = 0',
      '$cmb.SetBounds(20, 130, 140, 28)',
      '$btnDlg = New-Object System.Windows.Forms.Button',
      "$btnDlg.Name = 'btnOpenDlg'",
      "$btnDlg.Text = 'OpenDlg'",
      '$btnDlg.SetBounds(20, 170, 140, 32)',
      "$btnDlg.Add_Click({ $d = New-Object System.Windows.Forms.OpenFileDialog; $d.Title = 'ZVisionFileDlg'; $d.Filter = 'All files (*.*)|*.*'; if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { $lbl.Text = 'FILE:' + [System.IO.Path]::GetFileName($d.FileName) } })",
      '$lv = New-Object System.Windows.Forms.ListView',
      "$lv.Name = 'lvItems'",
      "$lv.View = 'Details'",
      "[void]$lv.Columns.Add('Code', 90); [void]$lv.Columns.Add('Qty', 80)",
      "$i1 = New-Object System.Windows.Forms.ListViewItem('SKU-01'); [void]$i1.SubItems.Add('10'); [void]$lv.Items.Add($i1)",
      "$i2 = New-Object System.Windows.Forms.ListViewItem('SKU-02'); [void]$i2.SubItems.Add('25'); [void]$lv.Items.Add($i2)",
      "foreach ($k in 3..12) { $it = New-Object System.Windows.Forms.ListViewItem(('SKU-' + $k.ToString('D2'))); [void]$it.SubItems.Add([string]($k * 5)); [void]$lv.Items.Add($it) }",
      '$lv.SetBounds(20, 215, 220, 90)',
      '$mbmp = New-Object System.Drawing.Bitmap(48, 48)',
      '$mg = [System.Drawing.Graphics]::FromImage($mbmp)',
      '$mg.Clear([System.Drawing.Color]::FromArgb(10, 30, 60))',
      '$wpen = New-Object System.Drawing.Pen([System.Drawing.Color]::White, 4)',
      '$mg.DrawLine($wpen, 4, 4, 44, 44); $mg.DrawLine($wpen, 44, 4, 4, 44)',
      '$mg.FillEllipse([System.Drawing.Brushes]::Gold, 14, 14, 20, 20)',
      '$wpen.Dispose(); $mg.Dispose()',
      `$mbmp.Save('${escapedMarkerPath}', [System.Drawing.Imaging.ImageFormat]::Png)`,
      '$pic = New-Object System.Windows.Forms.PictureBox',
      '$pic.SetBounds(340, 220, 48, 48)',
      '$pic.Image = $mbmp',
      "$pic.Add_Click({ $lbl.Text = 'CLICKED_PICTURE' })",
      '$cover = New-Object System.Windows.Forms.Form',
      "$cover.Text = 'ZVisionCoverWindow'; $cover.TopMost = $true; $cover.ShowInTaskbar = $false",
      "$cover.StartPosition = 'Manual'; $cover.SetBounds(700, 40, 560, 400)",
      // Reports its click counts in the title, so a test can read them without UIA
      '$guard = New-Object System.Windows.Forms.Form',
      "$guard.StartPosition = 'Manual'; $guard.SetBounds(40, 420, 360, 220); $guard.ShowInTaskbar = $false",
      '$script:slow = 0; $script:danger = 0',
      "$showCounts = { $guard.Text = 'ZVisionGuardWindow slow=' + $script:slow + ' danger=' + $script:danger }",
      '& $showCounts',
      '$btnSlow = New-Object System.Windows.Forms.Button',
      "$btnSlow.Text = 'Slow'; $btnSlow.SetBounds(10, 10, 120, 36)",
      '$btnSlow.Add_Click({ [System.Threading.Thread]::Sleep(400); $script:slow++; & $showCounts })',
      '$btnModal = New-Object System.Windows.Forms.Button',
      "$btnModal.Text = 'OpenModal'; $btnModal.SetBounds(150, 10, 120, 36)",
      "$btnModal.Add_Click({ $m = New-Object System.Windows.Forms.Form; $m.Text = 'ZVisionModalWindow'; $m.StartPosition = 'Manual'; $m.SetBounds(30, 500, 180, 130); $ok = New-Object System.Windows.Forms.Button; $ok.SetBounds(10, 10, 100, 36); $ok.DialogResult = 'OK'; $m.Controls.Add($ok); [void]$m.ShowDialog($guard) })",
      '$btnDanger = New-Object System.Windows.Forms.Button',
      "$btnDanger.Text = 'Danger'; $btnDanger.SetBounds(10, 100, 320, 40)",
      '$btnDanger.Add_Click({ $script:danger++; & $showCounts })',
      '$guard.Controls.AddRange(@($btnSlow, $btnModal, $btnDanger))',
      '$f.Controls.AddRange(@($lbl, $btn, $cmb, $btnDlg, $lv, $pic))',
      "$f.Add_Shown({ $cover.Show(); $guard.Show(); $f.Activate(); [Console]::Out.WriteLine('READY:' + $f.Handle.ToInt64()); [Console]::Out.Flush() })",
      '[System.Windows.Forms.Application]::Run($f)'
    ].join('\n');
    const encodedPs = Buffer.from(psScript, 'utf16le').toString('base64');
    probeFormProc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', encodedPs], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: false
    });
    let probeErr = '';
    probeFormProc.stderr.on('data', (d) => { probeErr += d.toString('utf8'); });
    await new Promise((resolve, reject) => {
      // PowerShell start-up alone can exceed 15 s on a loaded machine; a crash is reported at once below.
      const timer = setTimeout(() => reject(new Error(`Probe WinForms window timed out: ${probeErr}`)), 60000);
      probeFormProc.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Probe WinForms process exited early (code ${code}): ${probeErr}`));
      });
      probeFormProc.stdout.on('data', (d) => {
        if (d.toString('utf8').includes('READY:')) {
          clearTimeout(timer);
          resolve();
        }
      });
    });

    const winRes = await engine.windows({ include_hidden: false, filter: 'ZVisionProbeWindow' });
    ok(Array.isArray(winRes.windows) && winRes.windows.length >= 1, `Native windows enumerated ${winRes.windows.length} probe window(s)`);

    const candidate = winRes.windows[0];
    ok(candidate.client_bounds && candidate.client_bounds.w > 0, 'Native windows returns DWM client_bounds');
    const obs = await engine.observe({ hwnd: candidate.hwnd, with_image: true, max_width: 800, max_nodes: 60 });
    ok(/^[0-9a-f]{16}$/.test(obs.dhash), `Native observe computed 64-bit dHash (${obs.dhash})`);
    ok(Array.isArray(obs.nodes), `Native observe walked UIA tree (${obs.nodes.length} nodes)`);
    ok(typeof obs.image_base64 === 'string' && obs.image_base64.length > 100, `Native observe captured screenshot (${obs.image_base64.length} b64 chars)`);

    // Verify with_uia='off', with_uia='diff', and ROI capture
    const obsNoUia = await engine.observe({ hwnd: candidate.hwnd, with_image: false, with_uia: 'off' });
    ok(obsNoUia.uia_skipped === true && obsNoUia.nodes.length === 0, 'Native observe(with_uia=off) skips UIA traversal');

    const obsDiff1 = await engine.observe({ hwnd: candidate.hwnd, with_image: false, with_uia: 'diff' });
    const obsDiff2 = await engine.observe({ hwnd: candidate.hwnd, with_image: false, with_uia: 'diff' });
    ok(obsDiff2.uia_unchanged === true && obsDiff2.nodes.length === obsDiff1.nodes.length, 'Native observe(with_uia=diff) omits redundant UIA wire payload while preserving cached nodes');

    const cb = candidate.client_bounds;
    const obsRoi = await engine.observe({
      hwnd: candidate.hwnd,
      with_image: true,
      with_uia: 'off',
      roi: [cb.x + 10, cb.y + 10, 200, 120]
    });
    ok(obsRoi.roi && obsRoi.image_size.w === 200 && obsRoi.image_size.h === 120, `Native observe(roi) captures exact cropped dimensions (${obsRoi.image_size.w}x${obsRoi.image_size.h})`);

    // Verify native sample_pixels & find_color_bounds on white probe window
    const pxRes = await engine.samplePixels({ hwnd: candidate.hwnd, points: [[cb.x + 300, cb.y + 150]] });
    const pt0 = pxRes.pixels?.[0];
    ok(pt0 && pt0.in_bounds === true && pt0.r > 240 && pt0.g > 240 && pt0.b > 240, `Native samplePixels reads white probe pixel (${pt0?.hex})`);

    const boundsRes = await engine.findColorBounds({
      hwnd: candidate.hwnd,
      target_rgb: [255, 255, 255],
      tolerance: 15,
      roi: [cb.x, cb.y, cb.w, cb.h]
    });
    ok(boundsRes.found === true && boundsRes.w > 200 && boundsRes.h > 100, `Native findColorBounds locates white interior (${boundsRes.w}x${boundsRes.h})`);

    // Verify virtual mouse click triggers WinForms button without hijacking hardware cursor
    const btnNode = obs.nodes.find((n) => n.name === 'ApplyProbe' || n.aid === 'btnApplyProbe');
    ok(Boolean(btnNode), 'Probe UIA tree contains ApplyProbe button');
    // Posted clicks are handled asynchronously, so wait for the label instead of trusting the first frame.
    // UIA can report the new text before the control has repainted, so needFrame also waits for the changed frame.
    const waitForLabel = async (text, { first = null, timeoutMs = 5000, needFrame = false } = {}) => {
      const deadline = Date.now() + timeoutMs;
      let snap = first || await engine.observe({ hwnd: candidate.hwnd, with_image: false });
      let changed = null;
      for (;;) {
        if (snap.visual_changed === true && Array.isArray(snap.dirty_rect)) changed = snap;
        const found = snap.nodes.some((n) => n.name === text);
        if ((found && (changed || !needFrame)) || Date.now() >= deadline) return { found, changed, snap };
        await new Promise((r) => setTimeout(r, 100));
        snap = await engine.observe({ hwnd: candidate.hwnd, with_image: false });
      }
    };
    const pointerBefore = await engine.status();
    const vClick = await engine.act({
      hwnd: candidate.hwnd,
      observation_id: obs.observation_id,
      action: 'click',
      mode: 'virtual',
      show_arrows: false,
      index: btnNode.i,
      reason: 'Verify virtual mouse click without moving hardware cursor',
      observe_after: true
    });
    ok(vClick.ok === true, 'Virtual click succeeded');
    const pointerAfter = await engine.status();
    const landed = await waitForLabel('CLICKED_VIRTUAL', { first: vClick.observation, needFrame: true });
    ok(landed.found, 'Virtual click triggered WinForms button Click event (label -> CLICKED_VIRTUAL)');
    ok(Boolean(landed.changed), 'Post-click observation detects visual_changed and dirty_rect');
    let latestObs = landed.snap;

    if (buildInfo.backend === 'rust') {
      console.log('  skip  Click delivery and pointer_inputs_sent checks (the Rust host does not report them)');
    } else {
      ok(vClick.delivery === 'posted' && !vClick.warning, 'Virtual click on an uncovered button reports delivery=posted');
      // Count what the host sent instead of comparing cursor positions: a person may move the mouse meanwhile.
      ok(typeof pointerBefore.pointer_inputs_sent === 'number' && pointerAfter.pointer_inputs_sent === pointerBefore.pointer_inputs_sent, 'Virtual click left hardware cursor untouched (0 pointer inputs sent)');
      if (privateDesktop) {
        const obsMove = await engine.observe({ hwnd: candidate.hwnd, with_image: false, with_uia: 'off' });
        await engine.act({ hwnd: candidate.hwnd, observation_id: obsMove.observation_id, action: 'move', mode: 'physical', x: 300, y: 150, coord_space: 'client', reason: 'Positive control for pointer_inputs_sent' });
        ok((await engine.status()).pointer_inputs_sent > pointerAfter.pointer_inputs_sent, 'pointer_inputs_sent rises when the host drives the real cursor');
      }

      // A window over the target: WinForms hit-tests the click on mouse-up and drops it
      const coverHwnd = (await engine.windows({ filter: 'ZVisionCoverWindow' })).windows[0].hwnd;
      const moveCover = async (x, y) => {
        const o = await engine.observe({ hwnd: coverHwnd, with_image: false, with_uia: 'off' });
        await engine.act({ hwnd: coverHwnd, observation_id: o.observation_id, action: 'move_window', x, y, reason: 'Move cover window' });
      };
      const picClick = { action: 'click', x: 364, y: 244, coord_space: 'client', mode: 'virtual', show_arrows: false, reason: 'Click PictureBox' };
      const freshObs = async () => (await engine.observe({ hwnd: candidate.hwnd, with_image: false })).observation_id;

      await moveCover(30, 30);
      const coveredBtn = await engine.act({ hwnd: candidate.hwnd, observation_id: await freshObs(), action: 'click', mode: 'virtual', show_arrows: false, index: btnNode.i, reason: 'Click covered button' });
      ok(coveredBtn.delivery === 'bm_click', `Virtual click on a covered WinForms button switches to BM_CLICK (${coveredBtn.delivery})`);
      ok((await waitForLabel('CLICKED_VIRTUAL_2')).found, 'Covered WinForms button received exactly one more Click event');

      const coveredPic = await engine.act({ hwnd: candidate.hwnd, observation_id: await freshObs(), ...picClick });
      ok(coveredPic.delivery === 'unverified' && /^target_occluded: /.test(coveredPic.warning || ''), 'Virtual click on another covered WinForms control is reported as unverified');
      const coveredPlan = await engine.plan({ hwnd: candidate.hwnd, observation_id: await freshObs(), steps: [{ action: 'sleep', ms: 1 }, picClick] });
      ok(coveredPlan.warnings?.length === 1 && coveredPlan.warnings[0].step === 1 && /^target_occluded: /.test(coveredPlan.warnings[0].message), 'Plan reports the covered click as a warning on its step');
      const coveredLane = await engine.parallel({ hwnd: candidate.hwnd, observation_id: await freshObs(), show_arrows: false, lanes: [{ id: 'covered', steps: [picClick] }] });
      ok(/^target_occluded: /.test(coveredLane.lanes[0].warnings?.[0]?.message || ''), 'Parallel lane reports the covered click as a warning');
      ok(!(await waitForLabel('CLICKED_PICTURE', { timeoutMs: 500 })).found, 'WinForms dropped the covered PictureBox clicks, as the warning says');

      await moveCover(700, 40);
      const openPic = await engine.act({ hwnd: candidate.hwnd, observation_id: await freshObs(), ...picClick });
      ok(openPic.delivery === 'posted' && (await waitForLabel('CLICKED_PICTURE')).found, 'The same PictureBox click lands once it is uncovered');

      const findWindow = async (title, present = true) => {
        const deadline = Date.now() + 5000;
        for (;;) {
          const win = (await engine.windows({ filter: title })).windows[0];
          if (Boolean(win) === present || Date.now() >= deadline) return win;
          await new Promise((r) => setTimeout(r, 100));
        }
      };
      const guardHwnd = (await findWindow('ZVisionGuardWindow')).hwnd;
      const clickAt = async (hwnd, x, y, mode) => {
        const o = await engine.observe({ hwnd, with_image: false, with_uia: 'off' });
        return engine.act({ hwnd, observation_id: o.observation_id, action: 'click', mode, x, y, coord_space: 'client', show_arrows: false, reason: 'Click guard window' });
      };
      const pointerInputs = async () => (await engine.status()).pointer_inputs_sent;

      // mode=auto must not repeat a BM_CLICK whose handler has not repainted the window yet
      await moveCover(30, 400);
      const inputsBeforeSlow = await pointerInputs();
      const slowAuto = await clickAt(guardHwnd, 70, 28, 'auto');
      ok(slowAuto.delivery === 'bm_click' && slowAuto.resolved_mode === 'virtual', `Auto click keeps a BM_CLICK with a slow handler (${slowAuto.delivery}, ${slowAuto.resolved_mode})`);
      ok(await pointerInputs() === inputsBeforeSlow, 'Auto click sends no physical click after BM_CLICK');
      ok(Boolean(await findWindow('slow=1 danger=0')), 'Slow handler ran exactly once');
      await moveCover(700, 40);

      // A modal dialog disables its owner: nothing behind it may be pressed, covered (x=70) or visible (x=300)
      await clickAt(guardHwnd, 210, 28, 'virtual');
      const modal = await findWindow('ZVisionModalWindow');
      ok(Boolean(modal), 'Guard window opened its modal dialog');
      const inputsBeforeModal = await pointerInputs();
      for (const [x, mode] of [[70, 'virtual'], [300, 'virtual'], [70, 'auto']]) {
        const blocked = await clickAt(guardHwnd, x, 120, mode);
        ok(blocked.delivery === 'unverified' && blocked.resolved_mode === 'virtual' && /^target_blocked: /.test(blocked.warning || ''), `Click behind a modal dialog is reported as blocked (x=${x}, mode=${mode}, ${blocked.delivery}, ${blocked.resolved_mode})`);
      }
      ok(await pointerInputs() === inputsBeforeModal, 'Auto click behind a modal dialog does not fall back to a physical click on the dialog');
      await clickAt(modal.hwnd, 60, 28, 'virtual');
      ok(!(await findWindow('ZVisionModalWindow', false)), 'Modal dialog closed');
      ok(Boolean(await findWindow('slow=1 danger=0')), 'No button behind the modal dialog was pressed');
      await clickAt(guardHwnd, 300, 120, 'virtual');
      ok(Boolean(await findWindow('danger=1')), 'The same button works once the modal dialog is closed');
      latestObs = await engine.observe({ hwnd: candidate.hwnd, with_image: false });
    }

    // Verify native 1-RPC plan_batch with batch_strokes in virtual mode
    const planBatchRes = await engine.plan({
      hwnd: candidate.hwnd,
      observation_id: latestObs.observation_id,
      mode: 'virtual',
      coord_space: 'client',
      show_arrows: false,
      with_uia: 'off',
      steps: [
        { action: 'batch_strokes', strokes: [[[200, 40], [320, 40]], [[200, 60], [320, 60]]], steps: 2, reason: 'native batch strokes' }
      ]
    });
    ok(planBatchRes.ok === true && planBatchRes.completed_steps === 1, 'Native 1-RPC plan_batch with batch_strokes completed');

    // Verify native vectorizeImage & compareReference using generated synthetic PNG
    const testImgPath = path.join(tmpNativeDir, 'sample-landscape.png');
    const psImg = [
      'Add-Type -AssemblyName System.Drawing',
      '$bmp = New-Object System.Drawing.Bitmap(120, 90)',
      '$g = [System.Drawing.Graphics]::FromImage($bmp)',
      '$g.FillRectangle([System.Drawing.Brushes]::LightSkyBlue, 0, 0, 120, 45)',
      '$g.FillRectangle([System.Drawing.Brushes]::DarkGreen, 0, 45, 120, 45)',
      '$g.FillEllipse([System.Drawing.Brushes]::Gold, 20, 15, 24, 24)',
      "$bmp.Save('" + testImgPath.replace(/'/g, "''") + "', [System.Drawing.Imaging.ImageFormat]::Png)",
      '$g.Dispose(); $bmp.Dispose()'
    ].join('; ');
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psImg], { encoding: 'utf8' });

    const vecRes = await engine.vectorizeImage({
      image_path: testImgPath,
      canvas_rect: [cb.x + 10, cb.y + 10, 300, 200],
      palette_size: 4,
      max_strokes: 80
    });
    ok(Array.isArray(vecRes.palette) && vecRes.palette.length === 4 && vecRes.stroke_count > 0 && Array.isArray(vecRes.layers), `Native vectorizeImage produced ${vecRes.palette?.length} CIELAB colors and ${vecRes.stroke_count} strokes`);

    const cmpRes = await engine.compareReference({
      hwnd: candidate.hwnd,
      image_path: testImgPath,
      roi: [cb.x, cb.y, cb.w, cb.h],
      grid_cols: 4,
      grid_rows: 3,
      top_n: 3
    });
    ok(typeof cmpRes.similarity_pct === 'number' && Array.isArray(cmpRes.high_error_tiles) && cmpRes.high_error_tiles.length === 3, `Native compareReference returned similarity=${cmpRes.similarity_pct}% and ${cmpRes.high_error_tiles?.length} top error tiles`);

    // Verify parallel virtual lanes
    const parNative = await engine.parallel({
      hwnd: candidate.hwnd,
      observation_id: planBatchRes.observation.observation_id,
      mode: 'virtual',
      coord_space: 'client',
      show_arrows: false,
      lanes: [
        { id: 'arrow1', steps: [{ action: 'drag', from: [200, 80], to: [320, 80], steps: 2, reason: 'virtual drag 1' }] },
        { id: 'arrow2', steps: [{ action: 'drag', from: [200, 120], to: [320, 120], steps: 2, reason: 'virtual drag 2' }] }
      ]
    });
    ok(parNative.ok === true && parNative.lanes.length === 2, 'Native parallel virtual lanes completed');

    const ocrRes = await engine.ocr({ hwnd: candidate.hwnd });
    ok(ocrRes && typeof ocrRes.available === 'boolean', `Native OCR returned structured result (available=${ocrRes.available})`);

    // Verify dimmed RegionLockOverlay + capture immunity + emergency unlock
    const lockOn = await engine.lockRegion({
      action: 'lock',
      hwnd: candidate.hwnd,
      region: [cb.x, cb.y, cb.w, cb.h],
      policy: 'soft',
      ttl_ms: 10000
    });
    ok(lockOn.active === true && Array.isArray(lockOn.bounds) && lockOn.bounds.length === 4, 'Native region lock activates overlay and bounds');
    await new Promise((r) => setTimeout(r, 80));
    const pxUnderLock = await engine.samplePixels({ hwnd: candidate.hwnd, points: [[cb.x + 300, cb.y + 150]] });
    const lpt0 = pxUnderLock.pixels?.[0];
    ok(lpt0 && lpt0.r > 240 && lpt0.g > 240 && lpt0.b > 240, `Capture remains immune to RegionLockOverlay (${lpt0?.hex}, exclude=${lockOn.exclude_from_capture})`);
    const lockOff = await engine.lockRegion({ action: 'unlock' });
    ok(lockOff.active === false, 'Native region lock unlocks cleanly');

    // Verify mode=auto (UIA semantic + lock_region auto-unlock)
    const obsAuto = await engine.observe({ hwnd: candidate.hwnd, with_image: false, with_uia: 'full' });
    const btnAuto = obsAuto.nodes.find((n) => n.name === 'ApplyProbe' || n.aid === 'btnApplyProbe');
    const actAuto = await engine.act({
      hwnd: candidate.hwnd,
      observation_id: obsAuto.observation_id,
      action: 'click',
      mode: 'auto',
      lock_region: 'window',
      lock_policy: 'soft',
      index: btnAuto.i,
      reason: 'Verify mode=auto resolves UIA and unlocks region'
    });
    ok(actAuto.ok === true && actAuto.resolved_mode === 'uia', `mode=auto click with index resolved to ${actAuto.resolved_mode}`);
    const stAfterAuto = await engine.status();
    ok(stAfterAuto.region_lock && stAfterAuto.region_lock.active === false, 'mode=auto act auto-unlocked region overlay afterwards');

    // Verify plan with mode=auto + lock_region=window
    const obsPlanAuto = await engine.observe({ hwnd: candidate.hwnd, with_image: false, with_uia: 'off' });
    const planAuto = await engine.plan({
      hwnd: candidate.hwnd,
      observation_id: obsPlanAuto.observation_id,
      mode: 'auto',
      lock_region: 'window',
      lock_policy: 'soft',
      coord_space: 'client',
      show_arrows: false,
      with_uia: 'off',
      steps: [
        { action: 'batch_strokes', strokes: [[[200, 150], [320, 150]]], steps: 2, reason: 'auto mode plan batch stroke' }
      ]
    });
    ok(planAuto.ok === true && planAuto.completed_steps === 1, `Plan with mode=auto + lock_region=window completed (err=${JSON.stringify(planAuto.error || null)})`);
    const stAfterPlanAuto = await engine.status();
    ok(stAfterPlanAuto.region_lock && stAfterPlanAuto.region_lock.active === false, 'Plan with lock_region auto-unlocked cleanly');

    // Verify emergency stop clears any active region lock
    await engine.lockRegion({ action: 'lock', hwnd: candidate.hwnd, region: 'window', policy: 'soft', ttl_ms: 10000 });
    const stopRes = await engine.stop({ action: 'stop' });
    ok(stopRes.emergency_stopped === true, 'Native emergency stop latched');
    const stAfterStop = await engine.status();
    ok(stAfterStop.region_lock && stAfterStop.region_lock.active === false, 'Emergency stop cleared active region lock');
    const resetRes = await engine.stop({ action: 'reset' });
    ok(resetRes.emergency_stopped === false, 'Native emergency stop reset cleanly');

    // Phase 1: Verify extractTable on WinForms ListView
    const tblRes = await engine.extractTable({ hwnd: candidate.hwnd });
    ok(tblRes.found === true && tblRes.row_count >= 2 && tblRes.headers.includes('Code') && tblRes.headers.includes('Qty'), `Native extractTable extracted headers=[${tblRes.headers.join(',')}] rows=${tblRes.row_count}`);
    ok(JSON.stringify(tblRes.rows).includes('SKU-01') && JSON.stringify(tblRes.rows).includes('25'), 'Native extractTable captured row cell values');

    // Phase 1: Verify select_item on ComboBox
    const obsCmb = await engine.observe({ hwnd: candidate.hwnd, with_image: false, with_uia: 'full' });
    const cmbNode = obsCmb.nodes.find((n) => n.role === 'ComboBox' || n.aid === 'cmbMode');
    ok(Boolean(cmbNode), 'Probe UIA tree contains ComboBox cmbMode');
    const selAct = await engine.act({
      hwnd: candidate.hwnd,
      observation_id: obsCmb.observation_id,
      action: 'select_item',
      index: cmbNode.i,
      value: 'Beta',
      reason: 'Select Beta from ComboBox via UIA',
      observe_after: true
    });
    const cmbAfter = (selAct.observation?.nodes || []).find((n) => n.role === 'ComboBox' || n.aid === 'cmbMode');
    ok(selAct.ok === true && (cmbAfter?.val === 'Beta' || cmbAfter?.name === 'Beta'), `Native select_item updated ComboBox to Beta (val=${cmbAfter?.val})`);

    // Phase 1: Verify Rich Clipboard (text + image) with restore
    // The clipboard is shared with the visible desktop, so keep whatever the person has on it
    priorClipRestore = await engine.clipboardGet({ save_image_path: path.join(tmpNativeDir, 'prior-clipboard.png') });
    const setTxt = await engine.clipboardSet({ kind: 'text', text: 'ZVISION_CLIP_2026' });
    const getTxt = await engine.clipboardGet();
    ok(setTxt.ok === true && getTxt.has_text === true && getTxt.text === 'ZVISION_CLIP_2026', 'Native clipboard text roundtrip succeeded');
    const setImg = await engine.clipboardSet({ kind: 'image', image_path: testImgPath });
    const getImg = await engine.clipboardGet();
    ok(setImg.ok === true && getImg.has_image === true && getImg.image_size?.[0] === 120 && getImg.image_size?.[1] === 90, `Native clipboard image roundtrip succeeded (${getImg.image_size?.join('x')})`);

    // Phase 1: Verify File Dialog automator end-to-end
    const dlgBtn = (selAct.observation?.nodes || []).find((n) => n.name === 'OpenDlg' || n.aid === 'btnOpenDlg');
    ok(Boolean(dlgBtn), 'Probe UIA tree contains OpenDlg button');
    await engine.act({
      hwnd: candidate.hwnd,
      observation_id: selAct.observation.observation_id,
      action: 'click',
      mode: 'virtual',
      show_arrows: false,
      index: dlgBtn.i,
      reason: 'Open Windows OpenFileDialog asynchronously via virtual click'
    });
    const waitDlg = await engine.windows({ wait_for: 'ZVisionFileDlg', include_hidden: false, timeout_ms: 5000 });
    ok(waitDlg.matched === true && waitDlg.windows.length >= 1, `windows(wait_for) detected modal dialog ZVisionFileDlg in ${waitDlg.waited_ms}ms`);
    const dlgHwnd = waitDlg.windows[0].hwnd;
    const obsDlg = await engine.observe({ hwnd: dlgHwnd, with_image: false, with_uia: 'off' });
    const dlgAct = await engine.act({
      hwnd: dlgHwnd,
      observation_id: obsDlg.observation_id,
      action: 'file_dialog',
      file_path: testImgPath,
      confirm: true,
      allow_restricted: true,
      reason: 'Fill OpenFileDialog and confirm'
    });
    ok(dlgAct.ok === true, 'Native file_dialog action completed');
    await engine.windows({ wait_for: 'ZVisionFileDlg', wait_state: 'closed', timeout_ms: 4000 });
    const obsPostDlg = await engine.observe({ hwnd: candidate.hwnd, with_image: false, with_uia: 'full' });
    const updatedFileLbl = obsPostDlg.nodes.find((n) => (n.name || '').includes('FILE:sample-landscape.png'));
    ok(Boolean(updatedFileLbl), 'file_dialog populated path and updated probe label to FILE:sample-landscape.png');

    // Phase 1: Verify Window Manager (move_window, snap_window, minimize, restore)
    await engine.act({
      hwnd: candidate.hwnd,
      observation_id: obsPostDlg.observation_id,
      action: 'move_window',
      x: 90,
      y: 70,
      reason: 'Move probe window to (90,70)'
    });
    const wMoved = await engine.windows({ filter: 'ZVisionProbeWindow' });
    ok(Math.abs(wMoved.windows[0].bounds.x - 90) <= 15 && Math.abs(wMoved.windows[0].bounds.y - 70) <= 15, `move_window positioned probe near (90,70) (got ${wMoved.windows[0].bounds.x},${wMoved.windows[0].bounds.y})`);

    const obsSnap = await engine.observe({ hwnd: candidate.hwnd, with_image: false, with_uia: 'off' });
    await engine.act({
      hwnd: candidate.hwnd,
      observation_id: obsSnap.observation_id,
      action: 'snap_window',
      snap: 'left',
      reason: 'Snap probe window left half'
    });
    const obsMin = await engine.observe({ hwnd: candidate.hwnd, with_image: false, with_uia: 'off' });
    await engine.act({
      hwnd: candidate.hwnd,
      observation_id: obsMin.observation_id,
      action: 'minimize',
      reason: 'Minimize probe window'
    });
    await new Promise((r) => setTimeout(r, 80));
    const wMin = await engine.windows({ include_hidden: true, filter: 'ZVisionProbeWindow' });
    ok(wMin.windows[0].minimized === true, 'minimize flagged probe window as minimized');

    const obsRes = await engine.observe({ hwnd: candidate.hwnd, with_image: false, with_uia: 'off' });
    await engine.act({
      hwnd: candidate.hwnd,
      observation_id: obsRes.observation_id,
      action: 'restore',
      reason: 'Restore probe window'
    });
    await new Promise((r) => setTimeout(r, 80));
    const wRest = await engine.windows({ filter: 'ZVisionProbeWindow' });
    ok(wRest.windows[0].minimized === false, 'restore unminimized probe window');

    // Phase 2: Multi-scale matchTemplate + template_path selector + hover + modifier_drag + visual waiters + HUD
    await engine.act({
      hwnd: candidate.hwnd,
      observation_id: (await engine.observe({ hwnd: candidate.hwnd, with_image: false, with_uia: 'off' })).observation_id,
      action: 'move_window',
      x: 40,
      y: 40,
      width: 520,
      height: 360,
      reason: 'Reset probe geometry for Phase 2 checks'
    });
    const mtRes = await engine.matchTemplate({
      hwnd: candidate.hwnd,
      template_path: markerTplPath,
      min_score: 0.9,
      scales: [0.85, 1.0, 1.15],
      max_matches: 3
    });
    ok(mtRes.found === true && mtRes.score >= 0.9 && Array.isArray(mtRes.matches) && mtRes.matches.length >= 1, `Native multi-scale matchTemplate found marker (score=${mtRes.score}, scale=${mtRes.scale})`);

    const obsHover = await engine.observe({ hwnd: candidate.hwnd, with_image: false, with_uia: 'off' });
    const hoverTplAct = await engine.act({
      hwnd: candidate.hwnd,
      observation_id: obsHover.observation_id,
      action: 'hover',
      mode: 'virtual',
      show_arrows: false,
      template_path: markerTplPath,
      min_score: 0.85,
      duration_ms: 40,
      reason: 'Hover directly over matched marker template'
    });
    ok(hoverTplAct.ok === true, 'act(hover) resolved target via template_path');

    const cb2 = (await engine.windows({ filter: 'ZVisionProbeWindow' })).windows[0].client_bounds;
    const obsP2Plan = await engine.observe({ hwnd: candidate.hwnd, with_image: false, with_uia: 'off' });
    const p2Steps = [
      { action: 'wait_pixel_color', x: cb2.x + 300, y: cb2.y + 150, coord_space: 'screen', target_rgb: [255, 255, 255], tolerance: 15, timeout_ms: 3000 },
      { action: 'wait_template', template_path: markerTplPath, min_score: 0.85, timeout_ms: 3000 },
      { action: 'hover', x: 200, y: 100, duration_ms: 30, reason: 'Plan hover step' },
      { action: 'modifier_drag', from: [200, 100], to: [260, 120], modifiers: 'shift', steps: 2, reason: 'Shift+Drag in plan' }
    ];
    if (ocrRes.available) {
      p2Steps.unshift({ action: 'wait_ocr', text: 'sample', timeout_ms: 4000 });
    }
    const planP2 = await engine.plan({
      hwnd: candidate.hwnd,
      observation_id: obsP2Plan.observation_id,
      mode: 'virtual',
      coord_space: 'client',
      show_arrows: false,
      lock_region: 'window',
      lock_policy: 'soft',
      with_uia: 'off',
      steps: p2Steps
    });
    ok(planP2.ok === true && planP2.completed_steps === p2Steps.length, `Phase 2 plan (visual waiters + hover + modifier_drag + HUD) completed (${planP2.completed_steps}/${p2Steps.length}, err=${JSON.stringify(planP2.error || null)})`);

    const hudOn = await engine.lockRegion({
      action: 'lock',
      hwnd: candidate.hwnd,
      region: 'window',
      follow_window: true,
      status_text: 'Step 1/3: Syncing',
      ttl_ms: 8000
    });
    ok(hudOn.active === true && hudOn.follow_window === true && hudOn.status_text === 'Step 1/3: Syncing', 'RegionLockOverlay HUD initialized status_text & follow_window');
    const hudUpd = await engine.lockRegion({ action: 'status_text', status_text: 'Step 2/3: Done' });
    ok(hudUpd.status_text === 'Step 2/3: Done', 'RegionLockOverlay HUD updated status_text dynamically');
    await engine.lockRegion({ action: 'unlock' });

    // Phase 3: Conditionals (if_control/if_pixel/if_ocr), Assertions (assert_*), and 0-Token Macros
    const obsP3 = await engine.observe({ hwnd: candidate.hwnd, with_image: false, with_uia: 'full' });
    const p3PassSteps = [
      { action: 'assert_control', name: 'OpenDlg' },
      { action: 'assert_pixel', x: cb2.x + 300, y: cb2.y + 150, coord_space: 'screen', target_rgb: [255, 255, 255], tolerance: 15 },
      {
        action: 'if_control',
        name: 'OpenDlg',
        then_steps: [{ action: 'hover', x: 200, y: 100, duration_ms: 20, reason: 'Branch then hover' }],
        else_steps: [{ action: 'assert_control', name: 'MUST_NOT_RUN' }]
      },
      {
        action: 'if_control',
        name: 'NonExistentButtonXYZ',
        then_steps: [{ action: 'assert_control', name: 'MUST_NOT_RUN' }],
        else_steps: [{ action: 'assert_pixel', x: cb2.x + 300, y: cb2.y + 150, coord_space: 'screen', target_rgb: [255, 255, 255], tolerance: 15 }]
      }
    ];
    if (ocrRes.available) {
      p3PassSteps.splice(2, 0, { action: 'assert_ocr', text: 'sample' });
    }
    const planP3Pass = await engine.plan({
      hwnd: candidate.hwnd,
      observation_id: obsP3.observation_id,
      mode: 'virtual',
      coord_space: 'client',
      show_arrows: false,
      with_uia: 'off',
      steps: p3PassSteps
    });
    ok(planP3Pass.ok === true && planP3Pass.assertions_passed >= 3, `Phase 3 conditional & assertion plan passed (assertions=${planP3Pass.assertions_passed})`);

    // Failing assertion test
    const obsP3Fail = await engine.observe({ hwnd: candidate.hwnd, with_image: false, with_uia: 'off' });
    const planP3Fail = await engine.plan({
      hwnd: candidate.hwnd,
      observation_id: obsP3Fail.observation_id,
      with_uia: 'off',
      observe_after: false,
      steps: [
        { action: 'assert_pixel', x: cb2.x + 300, y: cb2.y + 150, coord_space: 'screen', target_rgb: [0, 0, 0], tolerance: 5, message: 'Expected black pixel' }
      ]
    });
    ok(planP3Fail.ok === false && planP3Fail.error?.code === 'assertion_failed', `Phase 3 failing assert_pixel returned assertion_failed (${planP3Fail.error?.message})`);

    // 0-Token Parameterized Macro save -> list -> run -> verify -> delete
    const savedMac = await engine.saveMacro({
      name: 'select_probe_option',
      description: 'Select an option in cmbMode and assert it applied',
      mode: 'uia',
      steps: [
        { action: 'select_item', automation_id: 'cmbMode', value: '{{option}}', reason: 'Select {{option}}' },
        { action: 'assert_control', automation_id: 'cmbMode', text: '{{option}}' }
      ]
    });
    const listMac = await engine.listMacros();
    ok(savedMac.saved === true && listMac.macros.some((m) => m.name === 'select_probe_option'), 'saveMacro & listMacros persisted parameterized workflow');

    const runMac = await engine.runMacro({
      name: 'select_probe_option',
      hwnd: candidate.hwnd,
      vars: { option: 'Gamma' },
      observe_after: true
    });
    const cmbGamma = (runMac.observation?.nodes || []).find((n) => n.aid === 'cmbMode');
    ok(runMac.ok === true && runMac.macro === 'select_probe_option' && cmbGamma?.val === 'Gamma', `runMacro replayed 0-token workflow -> Gamma (val=${cmbGamma?.val})`);

    const delMac = await engine.deleteMacro({ name: 'select_probe_option' });
    ok(delMac.deleted === true, 'deleteMacro removed macro cleanly');

    // Group 2: Auto-scroll ExtractTable, Set-of-Marks (with_som), and Redacted JSONL Audit Log
    const tblScroll = await engine.extractTable({ hwnd: candidate.hwnd, auto_scroll: true, max_pages: 5 });
    const rowsJson = JSON.stringify(tblScroll.rows);
    ok(tblScroll.found === true && tblScroll.row_count >= 12 && rowsJson.includes('SKU-01') && rowsJson.includes('SKU-12'), `extractTable(auto_scroll=true) collected ${tblScroll.row_count} rows across scrolled view (pages=${tblScroll.pages_scrolled})`);

    const obsSom = await engine.observe({ hwnd: candidate.hwnd, with_image: true, with_uia: 'off', with_som: 'on' });
    ok(Array.isArray(obsSom.som_marks) && obsSom.som_marks.length >= 1 && typeof obsSom.image_base64 === 'string', `observe(with_som=on) generated ${obsSom.som_marks?.length} SoM marks & annotated screenshot`);
    const somAct = await engine.act({
      hwnd: candidate.hwnd,
      observation_id: obsSom.observation_id,
      action: 'hover',
      mode: 'virtual',
      som_id: obsSom.som_marks[0].id,
      duration_ms: 20,
      reason: 'Hover SoM mark #1'
    });
    ok(somAct.ok === true, `act(hover) resolved target via som_id=${obsSom.som_marks[0].id}`);

    const auditPath = engine.getAuditLogPath();
    ok(fs.existsSync(auditPath), `Redacted JSONL audit log exists (${path.basename(auditPath)})`);
    const auditRaw = fs.readFileSync(auditPath, 'utf8');
    const auditLines = auditRaw.trim().split(/\r?\n/).map((l) => JSON.parse(l));
    ok(auditLines.some((e) => e.event === 'act') && auditLines.some((e) => e.event === 'plan') && auditLines.some((e) => e.event === 'lock'), 'Audit log recorded act, plan, and lock events');
    ok(!auditRaw.includes('ZVISION_CLIP_2026') && !auditRaw.includes('image_base64'), 'Audit log strictly redacted sensitive text and image payloads');

    // Group 3: Native geometric primitives (draw_shape: bezier, ellipse, filled rect)
    const obsShape = await engine.observe({ hwnd: candidate.hwnd, with_image: false, with_uia: 'off' });
    const shapePlan = await engine.plan({
      hwnd: candidate.hwnd,
      observation_id: obsShape.observation_id,
      mode: 'virtual',
      coord_space: 'client',
      show_arrows: false,
      with_uia: 'off',
      steps: [
        { action: 'draw_shape', shape: 'bezier', points: [[260, 30], [280, 10], [300, 60], [320, 30]], segments: 12, reason: 'Draw cubic bezier' },
        { action: 'draw_shape', shape: 'ellipse', rect: [260, 80, 60, 40], segments: 16, reason: 'Draw ellipse perimeter' },
        { action: 'draw_shape', shape: 'rect', rect: [260, 130, 40, 24], fill: true, fill_spacing: 6, reason: 'Draw filled rect' }
      ]
    });
    ok(shapePlan.ok === true && shapePlan.completed_steps === 3, `Native draw_shape (bezier/ellipse/rect fill) completed (${shapePlan.completed_steps}/3, err=${JSON.stringify(shapePlan.error || null)})`);
    }
  } finally {
    if (engine && priorClipRestore) {
      try {
        if (priorClipRestore.has_files) await engine.clipboardSet({ kind: 'files', files: priorClipRestore.files });
        else if (priorClipRestore.has_text) await engine.clipboardSet({ kind: 'text', text: priorClipRestore.text });
        else if (priorClipRestore.saved_image_path) await engine.clipboardSet({ kind: 'image', image_path: priorClipRestore.saved_image_path });
        else await engine.clipboardSet({ kind: 'clear' });
      } catch {}
    }
    if (probeFormProc) {
      try { probeFormProc.kill(); } catch {}
    }
    if (client) await client.close();
    fs.rmSync(tmpNativeDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
} else {
  console.log('  skip  Windows native compilation & read-only integration (non-win32 host)');
}

console.log(`\nAll z-vision tests passed (${passed} assertions).`);

import { svgEl } from './api.js';

export function createWorkstationSprite(driver, stateKey) {
  const svg = svgEl('svg', {
    width: 62,
    height: 50,
    viewBox: '0 0 78 62',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.6,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  });

  svg.append(
    svgEl('path', { d: 'M3 49 17 41h44l14 8v5L61 61H17L3 54Z', fill: 'currentColor', 'fill-opacity': 0.16 }),
    svgEl('path', { d: 'M3 49l14 7h44l14-7M17 56v5m44-5v5', 'stroke-opacity': 0.65 }),
    svgEl('path', { d: 'M26 57h26', 'stroke-width': 2.2 }),
  );

  // Operator silhouette tailored per AI driver
  if (driver === 'claude-cli') {
    svg.append(
      svgEl('polygon', { points: '22 14 31 19 31 29 22 34 13 29 13 19 22 14', fill: 'currentColor', 'fill-opacity': 0.18 }),
      svgEl('circle', { cx: 22, cy: 24, r: 2.5 }),
    );
  } else if (driver === 'codex-cli') {
    svg.append(
      svgEl('rect', { x: 13, y: 15, width: 18, height: 17, rx: 4, fill: 'currentColor', 'fill-opacity': 0.18 }),
      svgEl('path', { d: 'M17.5 23h3M23.5 23h3' }),
      svgEl('path', { d: 'M19 27h6' }),
    );
  } else if (driver === 'opencode-cli') {
    svg.append(
      svgEl('rect', { x: 14, y: 16, width: 16, height: 16, rx: 2.5 }),
      svgEl('rect', { x: 19, y: 21, width: 6, height: 6, rx: 1 }),
    );
  } else if (driver === 'grok-cli') {
    svg.append(
      svgEl('circle', { cx: 22, cy: 24, r: 9 }),
      svgEl('path', { d: 'm16 30 12-12' }),
    );
  } else if (driver === 'gemini-cli') {
    svg.append(
      svgEl('path', { d: 'M22 13 25.5 20.5 33 24l-7.5 3.5L22 35l-3.5-7.5L11 24l7.5-3.5L22 13Z' }),
    );
  } else {
    svg.append(
      svgEl('rect', { x: 13, y: 16, width: 18, height: 16, rx: 3 }),
      svgEl('path', { d: 'M17 24h10' }),
    );
  }

  // Shoulders seated behind desk
  svg.append(
    svgEl('path', { d: 'M11 49c2-12 20-12 22 0Z', fill: 'currentColor', 'fill-opacity': 0.28 }),
  );

  // State-driven Neo-Tactical workstation prop
  if (stateKey === 'working') {
    svg.append(
      svgEl('rect', { x: 42, y: 19, width: 26, height: 19, rx: 2.5, fill: 'currentColor', 'fill-opacity': 0.18 }),
      svgEl('path', { d: 'M47 25h11M47 29h16M47 33h8' }),
      svgEl('path', { d: 'M55 38v12M48 50h14' }),
    );
  } else if (stateKey === 'verifying') {
    svg.append(
      svgEl('path', { d: 'M55 17 65 21v9c0 6-4.2 10.2-10 12-5.8-1.8-10-6-10-12v-9l10-4Z', fill: 'currentColor', 'fill-opacity': 0.18 }),
      svgEl('path', { d: 'm50.5 29 3.2 3.2 6.3-6.4' }),
      svgEl('path', { d: 'M55 42v8' }),
    );
  } else if (stateKey === 'ready_merge') {
    svg.append(
      svgEl('polygon', { points: '55 18 67 24 67 38 55 44 43 38 43 24 55 18', fill: 'currentColor', 'fill-opacity': 0.18 }),
      svgEl('path', { d: 'M43 24 55 30l12-6M55 30v14' }),
      svgEl('path', { d: 'M55 11v4M49 13l2 2M61 13l-2 2' }),
    );
  } else if (stateKey === 'cooldown') {
    svg.append(
      svgEl('rect', { x: 44, y: 21, width: 22, height: 22, rx: 3, 'stroke-dasharray': '3 2' }),
      svgEl('path', { d: 'M55 25v14M49 28.5l12 7M61 28.5l-12 7' }),
      svgEl('path', { d: 'M55 43v7' }),
    );
  } else if (stateKey === 'missing' || stateKey === 'disabled') {
    svg.append(
      svgEl('rect', { x: 44, y: 22, width: 22, height: 16, rx: 2, 'stroke-opacity': 0.5 }),
      svgEl('path', { d: 'm50 26 10 8M60 26 50 34' }),
      svgEl('path', { d: 'M55 38v12', 'stroke-opacity': 0.5 }),
    );
  } else {
    // Ready: coffee mug + idle slim screen
    svg.append(
      svgEl('rect', { x: 44, y: 36, width: 11, height: 13, rx: 2 }),
      svgEl('path', { d: 'M55 39h3a2.5 2.5 0 0 1 0 5h-3' }),
      svgEl('path', { d: 'M47 32c0-2 1-2 1-4M51 32c0-2 1-2 1-4', 'stroke-opacity': 0.65 }),
      svgEl('path', { d: 'M63 22v28M60 26h6', 'stroke-opacity': 0.45 }),
    );
  }

  return svg;
}

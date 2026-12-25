// Isometric crew floor. Every object encodes state: a lit monitor is a running mission, a crate is a branch waiting for merge,
// a robot on the sofa is off duty or cooling down, robots at the round table are working one team mission.
const U = 80, C = 0.866, S = 0.5;
const COLS = 4, BAY = 2.7, GAP_X = 2.5, GAP_Y = 2.45, WALL = 3.05;
export const P = (x, y, z = 0) => [(x - y) * C * U, (x + y) * S * U - z * U];
const pts = (list) => list.map(([x, y]) => x.toFixed(1) + ',' + y.toFixed(1)).join(' ');
const poly = (list, fill, extra = '') => `<polygon points="${pts(list)}" style="fill:${fill}" ${extra}/>`;
const shades = (c) => [`color-mix(in oklab, ${c}, var(--lit) var(--lit-n))`, c, `color-mix(in oklab, ${c}, var(--shade) var(--shade-n))`];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function box(x, y, z, w, d, h, color, round = 0) {
  const [top, left, right] = shades(color);
  const face = (list, fill) => round
    ? `<polygon points="${pts(list)}" style="fill:${fill};stroke:${fill}" stroke-width="${round}" stroke-linejoin="round"/>`
    : poly(list, fill);
  return face([P(x, y + d, z + h), P(x + w, y + d, z + h), P(x + w, y + d, z), P(x, y + d, z)], left) +
    face([P(x + w, y + d, z + h), P(x + w, y, z + h), P(x + w, y, z), P(x + w, y + d, z)], right) +
    face([P(x, y, z + h), P(x + w, y, z + h), P(x + w, y + d, z + h), P(x, y + d, z + h)], top);
}
// Flat drawing surfaces: `front` faces lower left, `side` faces lower right. One unit equals U pixels.
const front = (x, y, z, inner) => { const [a, b] = P(x, y, z); return `<g transform="matrix(${C} ${S} 0 1 ${a} ${b})">${inner}</g>`; };
const side = (x, y, z, inner, extra = '') => { const [a, b] = P(x, y, z); return `<g transform="matrix(${C} ${-S} 0 1 ${a} ${b})" ${extra}>${inner}</g>`; };
const rect = (x, y, w, h, fill, extra = '') => `<rect x="${x * U}" y="${y * U}" width="${w * U}" height="${h * U}" style="fill:${fill}" ${extra}/>`;
const floor = (x, y, w, d, fill, extra = '') => poly([P(x, y), P(x + w, y), P(x + w, y + d), P(x, y + d)], fill, extra);
const shadow = (x, y, rx, ry) => { const [a, b] = P(x, y); return `<ellipse cx="${a}" cy="${b}" rx="${rx}" ry="${ry}" style="fill:var(--cast)"/>`; };

const EYES = {
  open: '<rect x="-15" y="-7" width="8" height="14" rx="4"/><rect x="7" y="-7" width="8" height="14" rx="4"/>',
  focus: '<rect x="-17" y="-5" width="12" height="9" rx="3"/><rect x="5" y="-5" width="12" height="9" rx="3"/>',
  sleep: '<rect x="-17" y="0" width="12" height="3.5" rx="1.7"/><rect x="5" y="0" width="12" height="3.5" rx="1.7"/>',
  sad: '<rect x="-17" y="-2" width="12" height="5" rx="2.5" transform="rotate(14 -11 0)"/><rect x="5" y="-2" width="12" height="5" rx="2.5" transform="rotate(-14 11 0)"/>',
};
const BADGE = ['', '', 'var(--bronze)', 'var(--bronze)', 'var(--silver)', 'var(--silver)'];

// Each CLI keeps a distinct silhouette on top of its head, so agents are told apart without reading.
function crest(driver, x, y, z, c) {
  if (driver === 'claude-cli') return box(x - 0.3, y - 0.08, z, 0.16, 0.16, 0.16, c, 5) + box(x + 0.14, y - 0.08, z, 0.16, 0.16, 0.16, c, 5);
  if (driver === 'codex-cli') {
    const [a, b] = P(x, y, z), t = b - 24;
    return `<path d="M${a} ${b}V${t}" style="stroke:${shades(c)[2]}" stroke-width="4"/><circle cx="${a}" cy="${t}" r="7" style="fill:${shades(c)[0]}"/>`;
  }
  if (driver === 'gemini-cli') {
    const [a, b] = P(x, y, z + 0.2);
    return `<path transform="translate(${a} ${b})" d="M0-17C2-5 5-2 17 0 5 2 2 5 0 17-2 5-5 2-17 0-5-2-2-5 0-17Z" style="fill:${shades(c)[0]}"/>`;
  }
  if (driver === 'grok-cli') return box(x - 0.36, y - 0.04, z, 0.72, 0.08, 0.13, c, 3);
  if (driver === 'opencode-cli') return box(x - 0.2, y - 0.17, z, 0.4, 0.34, 0.1, c, 4);
  return box(x - 0.34, y - 0.24, z, 0.68, 0.58, 0.07, 'var(--rug)', 4) + box(x - 0.22, y - 0.2, z + 0.07, 0.44, 0.4, 0.13, 'var(--rug)', 4);
}

export function robot(x, y, a, carry = false) {
  const off = a.key === 'disabled' || a.key === 'missing', nap = a.key === 'cooldown', busy = a.key === 'working' || a.key === 'verifying' || a.atTable;
  const sad = a.key === 'failed', check = a.key === 'verifying' && !a.atTable;
  const c = off ? 'var(--idle)' : a.color, dz = nap ? -0.1 : 0;
  const eyes = off || nap ? EYES.sleep : sad ? EYES.sad : busy ? EYES.focus : EYES.open;
  let out = box(x - 0.25, y - 0.18, 0.36, 0.5, 0.38, 0.6, c, 7);
  if (a.level >= 2) out += front(x - 0.07, y + 0.2, 0.84, `<circle cx="7" cy="7" r="7" style="fill:${a.level >= 6 ? 'var(--gold)' : BADGE[a.level]}"/><circle cx="7" cy="7" r="3" style="fill:var(--visor);opacity:.35"/>`);
  const armL = box(x - 0.42, y - 0.05, 0.72, 0.15, 0.42, 0.13, c, 6);
  const armR = sad || a.wave ? `<g class="${sad ? 'scratch' : 'wave'}">${box(x + 0.27, y - 0.12, 0.98, 0.15, 0.15, 0.5, c, 6)}</g>` : box(x + 0.27, y - 0.05, 0.72, 0.15, 0.42, 0.13, c, 6);
  const head = box(x - 0.38, y - 0.3, 1.04 + dz, 0.76, 0.6, 0.54, c, 10) +
    front(x - 0.32, y + 0.31, 1.52 + dz, `<rect width="${0.64 * U}" height="${0.38 * U}" rx="10" style="fill:var(--visor)"/><g class="eyes" transform="translate(${0.32 * U} ${0.19 * U})" style="fill:${off ? 'var(--idle)' : sad ? 'var(--h-bad)' : 'var(--eye)'}"><g class="${off || nap ? '' : 'blink'}">${eyes}</g></g>`) +
    crest(a.driver, x, y, 1.6 + dz, c);
  out += `<g class="${busy && !carry ? 'nod' : ''}">${head}</g><g class="${busy && !carry ? 'type' : ''}">${armL}</g><g class="${busy && !carry ? 'type late' : ''}">${armR}</g>`;
  if (check) {
    const [a1, b1] = P(x + 0.42, y + 0.36, 0.98);
    out += `<g transform="translate(${a1} ${b1})"><g class="scan"><path d="M7 9l12 13" stroke-width="6" stroke-linecap="round" style="stroke:var(--metal)"/><circle r="13" stroke-width="4.5" style="fill:var(--lens);stroke:var(--metal)"/></g></g>`;
  }
  if (nap) { const [zx, zy] = P(x + 0.2, y, 2.1); out += `<g class="zzz" transform="translate(${zx} ${zy})"><text>z</text><text x="12" y="-14" class="z2">z</text><text x="26" y="-30" class="z3">Z</text></g>`; }
  if (carry) out += box(x - 0.3, y + 0.05, 0.8, 0.6, 0.5, 0.42, 'var(--crate)', 2) + box(x - 0.06, y + 0.05, 1.18, 0.12, 0.5, 0.04, a.color);
  return out;
}

function chair(cx, cy) {
  return box(cx - 0.3, cy - 0.34, 0.3, 0.6, 0.12, 0.72, 'var(--chair)', 6) + box(cx - 0.3, cy - 0.3, 0.26, 0.6, 0.56, 0.1, 'var(--chair)', 5) + box(cx - 0.05, cy - 0.05, 0, 0.1, 0.1, 0.26, 'var(--chair)');
}

function desk(x, y, a, i) {
  const busy = a.key === 'working', check = a.key === 'verifying', bad = a.key === 'failed', on = busy || check;
  const cx = x + 1.02, cy = y - 0.3;
  let out = '';
  if (a.selected) out += floor(x - 0.32, y - 1, 2.3, 2.1, 'var(--pick)', 'class="pick"');
  if (on) out += `<ellipse cx="${P(x + 0.9, y + 0.6)[0]}" cy="${P(x + 0.9, y + 0.6)[1]}" rx="150" ry="80" fill="url(#glow)" class="glow"/>`;
  if (bad) out += `<ellipse cx="${P(x + 0.9, y + 0.6)[0]}" cy="${P(x + 0.9, y + 0.6)[1]}" rx="140" ry="74" fill="url(#alarm)" class="glow"/>`;
  out += floor(x + 0.08, y + 0.1, 1.85, 0.95, 'var(--cast)');
  out += chair(cx, cy);
  if (!a.away && !a.atTable) out += `<g style="--d:${(i * 0.7) % 4}s">${robot(cx, cy, a)}</g>`;
  // Desk: two panel legs and a top.
  out += box(x + 0.06, y + 0.08, 0, 0.1, 0.72, 0.68, 'var(--leg)') + box(x + 1.64, y + 0.08, 0, 0.1, 0.72, 0.68, 'var(--leg)');
  out += box(x + 0.16, y + 0.12, 0.3, 1.48, 0.05, 0.38, 'var(--leg)');
  out += box(x, y, 0.68, 1.8, 0.88, 0.08, 'var(--desk)', 3);
  // Desk lamp; its pool of light only shows when the room is dark.
  const [lx, ly] = P(x + 1.45, y + 0.3, 0.76);
  if (on) out += `<ellipse cx="${lx - 10}" cy="${ly + 8}" rx="46" ry="22" class="lamp-pool"/>`;
  out += box(x + 1.5, y + 0.12, 0.76, 0.2, 0.2, 0.03, 'var(--metal)') + box(x + 1.58, y + 0.18, 0.79, 0.04, 0.04, 0.42, 'var(--metal)') +
    box(x + 1.38, y + 0.14, 1.16, 0.26, 0.14, 0.1, on ? 'var(--lamp-head-on)' : 'var(--metal)', 3);
  // Monitor, screen facing the viewer.
  out += box(x + 0.16, y + 0.32, 0.76, 0.24, 0.26, 0.03, 'var(--metal)') + box(x + 0.22, y + 0.41, 0.78, 0.07, 0.08, 0.2, 'var(--metal)');
  out += box(x + 0.22, y + 0.06, 0.94, 0.07, 0.78, 0.56, 'var(--metal)', 3);
  const lines = [0.42, 0.26, 0.5, 0.34, 0.18, 0.46, 0.3, 0.4, 0.22, 0.5].map((w, n) => rect(0.07 + (n % 3) * 0.05, 0.07 + n * 0.09, Math.min(w, 0.5), 0.035, n % 4 === 1 ? 'var(--code-b)' : 'var(--code-a)', 'rx="1.5"')).join('');
  const tick = `<path d="M${0.24 * U} ${0.25 * U}l${0.1 * U} ${0.1 * U} ${0.18 * U}-${0.2 * U}" fill="none" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" style="stroke:var(--code-a)"/>`;
  const bar = `${rect(0.1, 0.36, 0.52, 0.05, 'var(--screen-off)', 'rx="2"')}<g class="progress">${rect(0.1, 0.36, 0.52, 0.05, 'var(--code-a)', 'rx="2"')}</g>`;
  const cross = `<path d="M${0.27 * U} ${0.13 * U}l${0.18 * U} ${0.18 * U}m0-${0.18 * U}l-${0.18 * U} ${0.18 * U}" stroke-width="6" stroke-linecap="round" style="stroke:#fff"/>`;
  const screen = bad ? 'var(--screen-bad)' : on ? 'var(--screen-on)' : 'var(--screen-off)';
  out += side(x + 0.295, y + 0.81, 1.47, rect(0, 0, 0.72, 0.49, screen, 'rx="3"') +
    (busy ? `<svg width="${0.72 * U}" height="${0.49 * U}" class="fine"><g class="code">${lines}</g></svg>` : check ? tick + bar : bad ? cross : `<circle cx="${0.66 * U}" cy="${0.43 * U}" r="2.2" style="fill:${a.key === 'disabled' || a.key === 'missing' ? 'var(--idle)' : 'var(--eye)'}"/>`));
  if (bad) { const [sx, sy] = P(x + 0.26, y + 0.45, 1.6); out += `<g class="smoke" transform="translate(${sx} ${sy})"><circle r="9"/><circle cx="8" cy="-14" r="7" class="s2"/><circle cx="-4" cy="-26" r="6" class="s3"/></g>`; }
  out += `<g class="fine">${box(x + 0.72, y + 0.4, 0.76, 0.6, 0.24, 0.025, 'var(--metal)', 2)}`;
  // Mug, with steam while the agent is free.
  const [mx, my] = P(x + 1.55, y + 0.62, 0.76);
  out += `<path d="M${mx - 8} ${my - 17}v14a8 4.5 0 0 0 16 0v-14Z" style="fill:var(--mug)"/><ellipse cx="${mx}" cy="${my - 17}" rx="8" ry="4.5" style="fill:var(--brew)"/><path d="M${mx + 8} ${my - 13}c8-1 8 9 0 8" fill="none" stroke-width="2.5" style="stroke:var(--mug)"/>`;
  if (a.key === 'ready' || a.key === 'ready_merge') out += `<path class="steam" style="--d:${(i * 0.9) % 3}s" d="M${mx - 2} ${my - 25}c-5-5 5-8 0-14" fill="none" stroke="var(--steam)" stroke-width="2.5" stroke-linecap="round"/>`;
  return `<g class="desk" data-member="${esc(a.id)}">${out}</g></g>`;
}

const STRAP = { safe: 'var(--safe)', unverified: 'var(--hazard)', risky: 'var(--h-bad)' };
export function crate(x, y, z, job) {
  const s = 0.66;
  if (!job.files) return `<g class="crate" data-crate="${esc(job.id)}">${box(x, y, z, s, s, 0.12, 'var(--crate)', 2)}${poly([P(x + 0.07, y + 0.07, z + 0.12), P(x + s - 0.07, y + 0.07, z + 0.12), P(x + s - 0.07, y + s - 0.07, z + 0.12), P(x + 0.07, y + s - 0.07, z + 0.12)], 'var(--crate-in)')}</g>`;
  const strap = STRAP[job.safety] || job.color, [t, l, r] = shades(strap), m = s / 2 - 0.09, h = 0.56;
  return `<g class="crate${job.safety === 'risky' ? ' risky' : ''}" data-crate="${esc(job.id)}">${box(x, y, z, s, s, h, 'var(--crate)', 2)}` +
    poly([P(x + m, y, z + h), P(x + m + 0.18, y, z + h), P(x + m + 0.18, y + s, z + h), P(x + m, y + s, z + h)], t) +
    poly([P(x + m, y + s, z + h), P(x + m + 0.18, y + s, z + h), P(x + m + 0.18, y + s, z + h - 0.2), P(x + m, y + s, z + h - 0.2)], l) +
    side(x + s, y + s - 0.12, z + 0.36, rect(0, 0, 0.3, 0.2, 'var(--paper)', 'rx="2"') + rect(0.05, 0.05, 0.2, 0.03, r) + rect(0.05, 0.11, 0.13, 0.03, shades(job.color)[2])) + '</g>';
}

function plant(x, y, k = 1) {
  const [a, b] = P(x, y);
  const leaf = (r, l) => `<path d="M0 0C${-l * 0.32} ${-l * 0.4} ${-l * 0.2} ${-l * 0.85} 0 ${-l} ${l * 0.2} ${-l * 0.85} ${l * 0.32} ${-l * 0.4} 0 0Z" transform="rotate(${r})" style="fill:${Math.abs(r) % 3 ? 'var(--leaf)' : 'var(--leaf-b)'}"/>`;
  return `<g transform="translate(${a} ${b}) scale(${k.toFixed(2)})"><ellipse rx="34" ry="16" style="fill:var(--cast)"/><g transform="translate(0 -36)"><g class="sway">${[[-58, 62], [55, 64], [-36, 84], [35, 80], [-15, 100], [16, 94], [0, 78]].map(([r, l]) => leaf(r, l)).join('')}</g></g><path d="M-21-42h42l-5 42a16 7 0 0 1-32 0Z" style="fill:var(--pot)"/><ellipse cy="-42" rx="21" ry="8" style="fill:var(--pot-b)"/></g>`;
}

// Weather outside follows recent outcomes: rain after a run of failures, sunshine when everything lands.
function windowPane(w, h, seed, weather) {
  const n = Math.round(w / 0.24);
  let city = '';
  for (let i = 0; i < n; i++) {
    const bh = 0.25 + ((i * 7 + seed) % 5) * 0.13;
    city += rect(i * w / n, h - bh, w / n - 0.02, bh, i % 2 ? 'var(--city)' : 'var(--city-b)');
    for (let k = 0; k < 3; k++) if ((i * 3 + k * 5 + seed) % 4 < 2) city += rect(i * w / n + 0.05, h - bh + 0.06 + k * 0.1, 0.05, 0.045, 'var(--lamp)');
  }
  const sky = weather === 'sun' ? `<g class="sun"><circle cx="${w * 0.72 * U}" cy="${0.32 * U}" r="${0.14 * U}" style="fill:var(--sunball)"/></g>` : '';
  const drops = Array.from({ length: Math.round(w * 14) }, (_, i) => [(i * 37 + seed * 11) % (w * U), (i * 53) % (h * U)]);
  const rain = weather === 'rain' ? rect(0, 0, w, h, 'var(--rain-sky)') + `<svg width="${w * U}" height="${h * U}"><g class="rain" style="--fall:${h * U}px">${[0, -h * U].map((dy) => drops.map(([dx, y]) => `<path d="M${dx} ${y + dy}l-6 16" stroke-width="2" stroke-linecap="round" style="stroke:var(--drop)"/>`).join('')).join('')}</g></svg>` : '';
  return rect(-0.07, -0.07, w + 0.14, h + 0.14, 'var(--frame)', 'rx="4"') + rect(0, 0, w, h, 'url(#sky)') + sky + city + rain + rect(w / 2 - 0.02, 0, 0.04, h, 'var(--frame)') + rect(0, h * 0.42, w, 0.035, 'var(--frame)');
}

// Merge queue: crates ride a belt along the bay door; the one being rebased or merged glows, a stuck one raises a red flag.
function belt(x, y, len, items) {
  let out = floor(x + 0.05, y + 0.08, 0.76, len, 'var(--cast)') + box(x, y, 0, 0.7, len, 0.16, 'var(--belt)', 3);
  for (let k = 0; k * 0.3 < len - 0.1; k++) out += poly([P(x + 0.04, y + 0.1 + k * 0.3, 0.161), P(x + 0.66, y + 0.1 + k * 0.3, 0.161), P(x + 0.66, y + 0.14 + k * 0.3, 0.161), P(x + 0.04, y + 0.14 + k * 0.3, 0.161)], 'var(--belt-line)');
  items.forEach((it, k) => {
    const cy = y + 0.1 + k * 0.74, live = ['rebasing', 'verifying', 'merging'].includes(it.status), stuck = it.status === 'failed' || it.status === 'conflict';
    out += `<g class="desk queue-item${live ? ' live' : ''}" data-queue="${esc(it.jobId)}">${live ? `<ellipse cx="${P(x + 0.35, cy + 0.33)[0]}" cy="${P(x + 0.35, cy + 0.33)[1]}" rx="52" ry="26" fill="url(#glow)" class="glow"/>` : ''}` +
      crate(x + 0.02, cy, 0.16, { id: it.jobId, files: 1, color: it.color, safety: stuck ? 'risky' : live ? 'safe' : 'unverified' });
    if (stuck) { const [fx, fy] = P(x + 0.35, cy + 0.33, 0.72); out += `<path d="M${fx} ${fy}v-34" stroke-width="3" style="stroke:var(--metal)"/><path d="M${fx} ${fy - 34}l20 6-20 6Z" style="fill:var(--h-bad)"/>`; }
    out += '</g>';
  });
  return out;
}

function mailbox(x, unread) {
  const [fx, fy] = P(x + 0.5, 0.12, 1.45);
  return `<g class="desk mailbox" data-mail="1">${box(x, 0.02, 1.05, 0.5, 0.26, 0.4, 'var(--mail)', 4)}` +
    poly([P(x + 0.06, 0.28, 1.4), P(x + 0.44, 0.28, 1.4), P(x + 0.44, 0.28, 1.36), P(x + 0.06, 0.28, 1.36)], 'var(--visor)') +
    (unread ? `${box(x + 0.1, 0.08, 1.45, 0.3, 0.04, 0.12, 'var(--paper)')}<g class="flag-up"><path d="M${fx} ${fy}v-30" stroke-width="3" style="stroke:var(--metal)"/><rect x="${fx}" y="${fy - 30}" width="18" height="11" rx="2" style="fill:var(--h-bad)"/></g>` : '') + '</g>';
}

function starFrame(y, star) {
  const face = `<rect x="${0.2 * U}" y="${0.16 * U}" width="${0.6 * U}" height="${0.42 * U}" rx="10" style="fill:${star.color}"/><rect x="${0.27 * U}" y="${0.24 * U}" width="${0.46 * U}" height="${0.24 * U}" rx="6" style="fill:var(--visor)"/>` +
    `<rect x="${0.36 * U}" y="${0.3 * U}" width="7" height="11" rx="3" style="fill:var(--eye)"/><rect x="${0.58 * U}" y="${0.3 * U}" width="7" height="11" rx="3" style="fill:var(--eye)"/>`;
  return side(0, y, 2.35, rect(-0.06, -0.06, 1.12, 1.02, 'var(--gold)', 'rx="6"') + rect(0, 0, 1, 0.9, 'var(--paper)', 'rx="3"') + face +
    `<text class="frame-t" x="${0.5 * U}" y="${0.72 * U}" text-anchor="middle">${esc(star.name)}</text><text class="frame-s" x="${0.5 * U}" y="${0.84 * U}" text-anchor="middle">${esc(star.caption)}</text>`);
}

function sofa(x, y) {
  return shadow(x + 1, y + 0.45, 95, 30) + box(x, y, 0, 2, 0.8, 0.3, 'var(--sofa)', 6) + box(x, y, 0.3, 2, 0.22, 0.52, 'var(--sofa)', 6) +
    box(x + 0.12, y + 0.24, 0.3, 0.86, 0.5, 0.08, 'var(--cushion)', 6) + box(x + 1.02, y + 0.24, 0.3, 0.86, 0.5, 0.08, 'var(--cushion)', 6) +
    box(x - 0.04, y, 0.3, 0.16, 0.8, 0.26, 'var(--sofa)', 6);
}
const sofaArm = (x, y) => box(x + 1.88, y, 0.3, 0.16, 0.8, 0.26, 'var(--sofa)', 6);

function coffee(x, y) {
  const [cx, cy] = P(x + 0.95, y + 0.4, 0.82);
  return shadow(x + 0.6, y + 0.4, 60, 22) + box(x, y, 0, 1.2, 0.6, 0.8, 'var(--desk)', 3) + box(x + 0.18, y + 0.08, 0.8, 0.46, 0.4, 0.6, 'var(--metal)', 4) +
    side(x + 0.64, y + 0.4, 1.22, rect(0, 0, 0.26, 0.12, 'var(--screen-on)', 'rx="2"') + `<circle cx="${0.36 * U}" cy="${0.06 * U}" r="3" style="fill:var(--eye)"/>`) +
    `<g class="fine"><path d="M${cx - 6} ${cy - 12}v9a6 3.5 0 0 0 12 0v-9Z" style="fill:var(--mug)"/><path class="steam" d="M${cx} ${cy - 18}c-4-4 4-7 0-12" fill="none" stroke="var(--steam)" stroke-width="2" stroke-linecap="round"/></g>`;
}

function shredder(x, y) {
  const [px, py] = P(x + 0.35, y + 0.5, 0.2);
  return `<g class="shredder">${shadow(x + 0.35, y + 0.3, 40, 18)}${box(x, y, 0, 0.7, 0.55, 0.62, 'var(--shred)', 4)}${box(x - 0.03, y - 0.03, 0.62, 0.76, 0.61, 0.1, 'var(--metal)', 3)}` +
    poly([P(x + 0.12, y + 0.24, 0.72), P(x + 0.58, y + 0.24, 0.72), P(x + 0.58, y + 0.32, 0.72), P(x + 0.12, y + 0.32, 0.72)], 'var(--visor)') +
    `<g class="fine">${[-12, -4, 4, 12].map((d) => `<path d="M${px + d} ${py - 18}v14" stroke-width="3" style="stroke:var(--paper)"/>`).join('')}</g></g>`;
}

const seatX = (x, n, k) => (n > 1 ? x + 0.55 + k * 2.3 / (n - 1) : x + 1.6);
function meeting(x, y, team) {
  const seats = team.seats.slice(0, 4), w = 3.2, d = 1.25;
  let out = shadow(x + w / 2, y + d / 2 + 0.1, 170, 60);
  seats.forEach((a, n) => {
    const sx = seatX(x, seats.length, n);
    out += chair(sx, y - 0.2) + `<g class="desk" data-member="${esc(a.id)}" style="--d:${n * 0.5}s">${robot(sx, y - 0.2, { ...a, atTable: true })}</g>`;
  });
  const [hx, hy] = P(x + w / 2, y + d / 2, 0.76);
  out += `<g class="table-top" data-crate="${esc(team.id)}">` + box(x + w / 2 - 0.12, y + d / 2 - 0.12, 0, 0.24, 0.24, 0.66, 'var(--leg)') + box(x, y, 0.66, w, d, 0.08, 'var(--desk)', 18) +
    `<g transform="translate(${hx} ${hy})"><g class="holo"><ellipse rx="70" ry="22" style="fill:var(--holo);opacity:.35"/><path d="M-44 0L-30-78H30L44 0Z" style="fill:url(#holo)"/>` +
    `${[0, 1, 2].map((k) => `<rect x="-22" y="${-66 + k * 16}" width="${[44, 30, 38][k]}" height="5" rx="2.5" style="fill:var(--holo)"/>`).join('')}</g></g></g>`;
  return `<g class="table${team.waiting ? ' waiting' : ''}">${out}</g>`;
}

const tagHeight = (a) => (a.key === 'missing' ? 1.3 : 2.2);

/**
 * agents: { id, driver, color, key, level, selected, away, atTable }[] (desk agents first, lounge agents are the
 * ones with key disabled, cooldown or missing). crates: { id, color, files, safety, hidden }[]. tickets: { color }[].
 */
export function buildScene({ agents, crates, tickets, running, queued, stats, merges, team, conveyor = [], mail = 0, star = null, weather = 'plain' }) {
  const lounge = agents.filter((a) => ['disabled', 'cooldown', 'missing'].includes(a.key));
  const staff = agents.filter((a) => !lounge.includes(a));
  const rows = Math.max(2, Math.ceil((staff.length + 1) / COLS));
  const W = BAY + COLS * GAP_X + 0.2, L0 = rows * GAP_Y + 1.1;
  const sofaStart = BAY + (team ? 4.4 : 0.5), perRow = Math.max(1, Math.floor((W - 2.8 - sofaStart) / 2.4));
  const sofas = Math.max(1, Math.ceil(lounge.length / 2)), sofaRows = Math.ceil(sofas / perRow);
  const D = L0 + Math.max(team ? 2.5 : 0, 0.6 + sofaRows * 1.6) + 0.3;
  const spots = [...staff, null].map((_, i) => ({ x: BAY + 0.35 + (i % COLS) * GAP_X, y: 1.75 + Math.floor(i / COLS) * GAP_Y }));
  const minX = -D * C * U - 26, maxX = W * C * U + 26, minY = -WALL * U - 20, maxY = (W + D) * S * U + 40;
  const vb = { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  let s = `<svg viewBox="${vb.x} ${vb.y} ${vb.w} ${vb.h}"><defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--sky-a)"/><stop offset="1" style="stop-color:var(--sky-b)"/></linearGradient>
    <linearGradient id="holo" x1="0" y1="1" x2="0" y2="0"><stop offset="0" style="stop-color:var(--holo);stop-opacity:.5"/><stop offset="1" style="stop-color:var(--holo);stop-opacity:0"/></linearGradient>
    <radialGradient id="glow"><stop offset="0" style="stop-color:var(--glow);stop-opacity:var(--glow-n)"/><stop offset="1" style="stop-color:var(--glow);stop-opacity:0"/></radialGradient>
    <radialGradient id="alarm"><stop offset="0" style="stop-color:var(--h-bad);stop-opacity:.4"/><stop offset="1" style="stop-color:var(--h-bad);stop-opacity:0"/></radialGradient></defs>`;

  // Slab, floorboards, rugs, sunlight.
  s += box(0, 0, -0.3, W, D, 0.3, 'var(--floor)');
  for (let i = 0; i * 0.5 < D; i++) if (i % 2) s += floor(0, i * 0.5, W, Math.min(0.5, D - i * 0.5), 'var(--board)');
  for (let r = 0; r < rows; r++) s += floor(BAY + 0.1, 0.7 + r * GAP_Y, COLS * GAP_X - 0.2, 2.2, 'var(--rug-floor)');
  s += floor(BAY + 0.1, L0 + 0.15, W - BAY - 0.3, D - L0 - 0.35, 'var(--lounge)', 'rx="12"');
  s += poly([P(0, 1.6), P(0, 0.5), P(4.6, 2.3), P(4.6, 3.9)], 'var(--sun)');

  // Walls.
  s += poly([P(0, 0, 0), P(W, 0, 0), P(W, 0, WALL), P(0, 0, WALL)], 'var(--wall)') + poly([P(0, 0, 0), P(0, D, 0), P(0, D, WALL), P(0, 0, WALL)], 'var(--wall-b)');
  s += poly([P(0, 0, WALL), P(W, 0, WALL), P(W, -0.14, WALL), P(-0.14, -0.14, WALL), P(-0.14, D, WALL), P(0, D, WALL)], 'var(--wall-top)');
  s += poly([P(0, 0, 0.14), P(W, 0, 0.14), P(W, 0, 0), P(0, 0, 0)], 'var(--skirt)') + poly([P(0, 0, 0.14), P(0, D, 0.14), P(0, D, 0), P(0, 0, 0)], 'var(--skirt)');
  s += side(0, 1.75, 2.65, windowPane(1.3, 1.3, 3, weather)) + front(W - 2.5, 0, 2.65, windowPane(1.8, 1.3, 1, weather));
  if (star) s += starFrame(D - 0.5, star);
  s += mailbox(1.25, mail);

  // Wall board: live counts plus 24 hours of outcomes, one bar per hour.
  const bw = 5.6, bars = stats.bars, peak = Math.max(1, ...bars.map((b) => Math.max(b.good, b.bad)));
  s += front(3.4, 0, 2.88, rect(-0.08, -0.08, bw + 0.16, 1.5, 'var(--metal)', 'rx="8"') + rect(0, 0, bw, 1.34, 'var(--board-bg)', 'rx="4"') +
    [[running, 'running'], [crates.filter((c) => c.files).length, 'to merge'], [queued, 'queued']].map(([n, label], k) =>
      `<text class="wall-n" x="${(0.2 + k * 1.2) * U}" y="${0.72 * U}">${n}</text><text class="wall-t" x="${(0.2 + k * 1.2) * U}" y="${1.06 * U}">${label}</text>`).join('') +
    `<text class="wall-t" x="${3.7 * U}" y="${1.2 * U}">${esc(stats.caption)}</text>` + rect(3.7, 0.66, 1.75, 0.012, 'var(--board-dim)') +
    bars.map((b, i) => (b.good ? rect(3.7 + i * 0.073, 0.66 - 0.42 * b.good / peak, 0.055, 0.42 * b.good / peak, 'var(--h-good)', 'rx="1.5"') : '') +
      (b.bad ? rect(3.7 + i * 0.073, 0.672, 0.055, 0.3 * b.bad / peak, 'var(--h-bad)', 'rx="1.5"') : '')).join(''));

  // Pin board: one sticky note per queued mission.
  const notes = tickets.slice(0, 8);
  s += front(9.18, 0, 2.8, rect(-0.05, -0.05, 1.1, 1.36, 'var(--frame)', 'rx="5"') + rect(0, 0, 1.0, 1.26, 'var(--cork)', 'rx="3"') +
    notes.map((t, i) => rect(0.07 + (i % 2) * 0.47, 0.08 + Math.floor(i / 2) * 0.29, 0.4, 0.24, t.color, `rx="2" class="note-pin" style="--d:${i * 0.15}s"`) + rect(0.12 + (i % 2) * 0.47, 0.15 + Math.floor(i / 2) * 0.29, 0.26, 0.025, 'rgb(0 0 0 / .25)')).join('') +
    (tickets.length > 8 ? `<text class="wall-t" x="${0.5 * U}" y="${1.22 * U}" text-anchor="middle">+${tickets.length - 8}</text>` : ''));

  // Merge bay: roll-up door plus painted floor.
  const doorY = 5.3, dw = 2.9;
  s += side(0, doorY, 2.05, rect(-0.1, -0.1, dw + 0.2, 2.15, 'var(--metal)') + rect(0, 0, dw, 2.05, 'var(--door-gap)') +
    `<g class="roll">${rect(0, 0, dw, 2.05, 'var(--door)')}${Array.from({ length: 8 }, (_, i) => rect(0, 0.1 + i * 0.24, dw, 0.025, 'var(--door-b)')).join('')}${rect(0, 1.86, dw, 0.1, 'var(--hazard)')}</g>`, 'class="door"');
  s += floor(0.95, doorY - dw, 1.65, dw, 'var(--bay)') + `<polygon points="${pts([P(0.95, doorY - dw), P(2.6, doorY - dw), P(2.6, doorY), P(0.95, doorY)])}" fill="none" stroke-width="5" stroke-dasharray="16 10" style="stroke:var(--hazard)"/>`;

  // Depth-sorted objects.
  const items = [{ k: 0.15 + doorY - dw, svg: belt(0.15, doorY - dw + 0.05, dw - 0.1, conveyor.slice(0, 4)) }], crateAt = {};
  crates.slice(0, 16).forEach((c, i) => {
    const cell = i % 8, lvl = Math.floor(i / 8), col = cell % 2, row = Math.floor(cell / 2);
    const x = 1.04 + col * 0.78, y = doorY - dw + 0.05 + row * 0.72;
    crateAt[c.id] = { x, y, z: lvl * 0.57 };
    if (!c.hidden) items.push({ k: x + y + lvl * 0.01, svg: (lvl ? '' : floor(x + 0.05, y + 0.08, 0.74, 0.7, 'var(--cast)')) + crate(x, y, lvl * 0.57, c) });
  });
  const tagAt = new Map(), deskAt = {};
  staff.forEach((a, i) => {
    items.push({ k: spots[i].x + spots[i].y, svg: desk(spots[i].x, spots[i].y, a, i) });
    deskAt[a.id] = { x: spots[i].x + 1.02, y: spots[i].y - 0.3 };
    tagAt.set(a.id, [spots[i].x + 1.02, spots[i].y - 0.3, tagHeight(a)]);
  });
  const free = spots[staff.length];
  items.push({ k: free.x + free.y, svg: `<g class="desk" data-member="new"><polygon points="${pts([P(free.x - 0.1, free.y - 0.7), P(free.x + 1.9, free.y - 0.7), P(free.x + 1.9, free.y + 0.95), P(free.x - 0.1, free.y + 0.95)])}" stroke-width="4" stroke-dasharray="12 9" style="fill:var(--free);stroke:var(--free-line)"/></g>` });

  // Lounge: optional round table for the active team mission, sofas for whoever is off the floor, a coffee corner.
  let tableAt = null;
  if (team) {
    const tx = BAY + 0.5, ty = L0 + 0.95;
    items.push({ k: tx + ty, svg: meeting(tx, ty, team) });
    const n = Math.min(4, team.seats.length);
    team.seats.slice(0, 4).forEach((a, k) => tagAt.set(a.id, [seatX(tx, n, k), ty - 0.2, 2.2]));
    tableAt = [tx + 2.1, ty + 1.75, 0];
  }
  for (let k = 0; k < sofas; k++) {
    const sx = sofaStart + (k % perRow) * 2.4, sy = L0 + 0.45 + Math.floor(k / perRow) * 1.6;
    const pair = lounge.slice(k * 2, k * 2 + 2);
    items.push({
      k: sx + sy,
      svg: sofa(sx, sy) + pair.map((a, n) => { tagAt.set(a.id, [sx + 0.55 + n * 0.9, sy + 0.42, tagHeight(a) - 0.05]); return `<g class="desk" data-member="${esc(a.id)}" style="--d:${n * 0.8}s">${a.selected ? floor(sx + 0.1 + n * 0.9, sy - 0.3, 0.9, 1.3, 'var(--pick)') : ''}${robot(sx + 0.55 + n * 0.9, sy + 0.42, a)}</g>`; }).join('') + sofaArm(sx, sy),
    });
  }
  items.push({ k: W - 2.6 + L0 + 1, svg: coffee(W - 2.6, L0 + 1) });
  const shredAt = { x: 0.8, y: doorY + 0.45, z: 0.72 };
  items.push({ k: 0.5 + doorY + 0.2, svg: shredder(0.45, doorY + 0.2) });

  // Plants grow with merged work; more pots appear at 10, 25 and 50 merges.
  const grow = 0.85 + Math.min(merges, 60) / 60 * 0.55;
  items.push({ k: 0.9, svg: plant(0.55, 0.5, 1.05 * grow) }, { k: W, svg: plant(W - 0.45, 0.5, 0.95 * grow) });
  if (merges >= 10) items.push({ k: W + D, svg: plant(W - 0.5, D - 0.5, 0.8 * grow) });
  if (merges >= 25) items.push({ k: 0.5 + D, svg: plant(0.5, D - 0.45, 0.75 * grow) });
  if (merges >= 50) items.push({ k: 9.9, svg: plant(9.75, 0.35, 0.6 * grow) });
  s += items.sort((a, b) => a.k - b.k).map((o) => o.svg).join('') + '</svg>';

  const at = (x, y, z) => { const [a, b] = P(x, y, z); return { left: (a - vb.x) / vb.w * 100, top: (b - vb.y) / vb.h * 100 }; };
  return {
    svg: s, ratio: vb.w / vb.h, vb,
    tags: Object.fromEntries([...tagAt].map(([id, p]) => [id, at(...p)])),
    free: at(free.x + 0.9, free.y + 0.12, 0), bay: at(0, doorY - dw / 2, 2.32), table: tableAt && at(...tableAt),
    world: { deskAt, crateAt, shredAt, beltAt: Object.fromEntries(conveyor.slice(0, 4).map((it, k) => [it.jobId, { x: 0.17, y: doorY - dw + 0.15 + k * 0.74, z: 0.16 }])), door: { x: 0, y: doorY - dw / 2 }, bayIn: { x: 1.2, y: doorY - dw / 2 }, aisle: BAY + 0.1 },
  };
}

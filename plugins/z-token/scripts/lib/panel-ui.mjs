/**
 * Self-contained HTML/CSS/SVG/JS renderer for the Z-Token Antigravity MCP App.
 *
 * Design invariants:
 * - Zero external requests (Antigravity MCP App CSP default-src 'none').
 * - Zero hardcoded hex colors (Living Slate hsl() + Antigravity host CSS vars).
 * - Adaptive layout: 1-column 4-tab view in narrow aux_pane (<840px), expanding
 *   to a 3-column telemetry cockpit in wide global sidebar (>=840px).
 * - Mock-DOM safe ES5 controller script for bench/panel-test.mjs.
 */

import { fmtTok, fmtInt, fmtUsd } from "./usage-reader.mjs";

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));
}

function fmtApproxUsd(v) {
  const s = fmtUsd(v);
  return s.startsWith("<") || s.startsWith("-<") ? s : `~${s}`;
}

export function renderPanelHtml(initialMetrics, opts = {}) {
  const m = initialMetrics || {};
  const u = m.usage || {};
  const d = m.diet || {};
  const version = esc(opts.version || "1.16.0");
  const updated = new Date(m.updatedAt || Date.now()).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
  const savedTok = Math.round(Number(m.blockedBytes || 0) / 3.6);
  const recentRows = (m.recent || [])
    .map(
      (r) =>
        `<li><div class="row-l"><span class="row-t" title="${esc(r.label)}">${esc(r.label)}</span></div><div class="row-r">${
          r.bytes > 0 ? fmtTok(r.bytes / 3.6) : "-"
        }</div></li>`
    )
    .join("");
  const modelRows = (u.byModel || [])
    .map(
      (mod) =>
        `<li><div class="row-l"><span class="row-t" title="${esc(mod.model)}">${esc(mod.model)}</span><span class="row-s">${fmtInt(
          mod.steps || 0
        )} steps · ${fmtApproxUsd(mod.estCostUsd || 0)}</span></div><div class="row-r">${fmtTok(
          mod.totalTokens || 0
        )}<span class="row-rs">${Math.round(Number(mod.cacheHitRate || 0) * 100)}% cache</span></div></li>`
    )
    .join("");

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Zero Token</title>
<style>
:root{
  color-scheme:light dark;
  --bg:var(--color-background-primary,hsl(216 28% 96%));
  --card:var(--color-background-secondary,hsl(0 0% 100%));
  --elev:hsl(210 40% 98%);
  --fg:var(--color-text-primary,hsl(222 47% 11%));
  --mut:var(--color-text-secondary,hsl(215 19% 35%));
  --line:var(--color-border-primary,hsl(214 32% 91%));
  --line-sub:hsl(210 38% 95%);
  --jade:hsl(142 59% 30%);
  --steel:hsl(207 90% 31%);
  --amethyst:hsl(265 48% 48%);
  --gold:hsl(32 60% 36%);
  --danger:hsl(0 60% 48%);
  --jade-bg:hsla(142 59% 30% / 0.12);
  --gold-bg:hsla(32 60% 36% / 0.14);
  --danger-bg:hsla(0 60% 48% / 0.14);
  --steel-bg:hsla(207 90% 31% / 0.10);
  --accent:var(--jade);
}
@media (prefers-color-scheme:dark){
  :root{
    --bg:var(--color-background-primary,hsl(220 19% 6%));
    --card:var(--color-background-secondary,hsl(226 24% 11%));
    --elev:hsl(225 24% 14%);
    --fg:var(--color-text-primary,hsl(225 22% 92%));
    --mut:var(--color-text-secondary,hsl(222 14% 65%));
    --line:var(--color-border-primary,hsl(222 18% 17%));
    --line-sub:hsl(222 22% 14%);
    --jade:hsl(139 27% 49%);
    --steel:hsl(215 39% 61%);
    --amethyst:hsl(267 28% 64%);
    --gold:hsl(41 47% 55%);
    --danger:hsl(0 45% 65%);
    --jade-bg:hsla(139 27% 49% / 0.14);
    --gold-bg:hsla(41 47% 55% / 0.14);
    --danger-bg:hsla(0 45% 65% / 0.14);
    --steel-bg:hsla(215 39% 61% / 0.12);
    --accent:var(--jade);
  }
}
html[data-theme="dark"]{
  --bg:var(--color-background-primary,hsl(220 19% 6%));
  --card:var(--color-background-secondary,hsl(226 24% 11%));
  --elev:hsl(225 24% 14%);
  --fg:var(--color-text-primary,hsl(225 22% 92%));
  --mut:var(--color-text-secondary,hsl(222 14% 65%));
  --line:var(--color-border-primary,hsl(222 18% 17%));
  --line-sub:hsl(222 22% 14%);
  --jade:hsl(139 27% 49%);
  --steel:hsl(215 39% 61%);
  --amethyst:hsl(267 28% 64%);
  --gold:hsl(41 47% 55%);
  --danger:hsl(0 45% 65%);
  --jade-bg:hsla(139 27% 49% / 0.14);
  --gold-bg:hsla(41 47% 55% / 0.14);
  --danger-bg:hsla(0 45% 65% / 0.14);
  --steel-bg:hsla(215 39% 61% / 0.12);
  --accent:var(--jade);
}
*{box-sizing:border-box}
html,body{margin:0;height:100%}
body{
  background:var(--bg);
  color:var(--fg);
  font:12.5px/1.4 var(--font-sans,"Inter",system-ui,-apple-system,"Segoe UI",sans-serif);
  padding:12px;
  font-variant-numeric:tabular-nums;
}
:focus-visible{outline:2px solid var(--steel);outline-offset:2px}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
.shell{max-width:1440px;margin:0 auto;width:100%}
.cockpit>*{min-width:0}
.head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;flex-wrap:wrap}
.head-l{display:flex;align-items:baseline;gap:8px;min-width:0}
h1{font-size:15px;font-weight:600;margin:0;letter-spacing:-.01em}
.sub{color:var(--mut);font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bar{display:flex;align-items:center;gap:6px;margin-bottom:10px;flex-wrap:wrap}
button,select,input{
  font:inherit;font-size:11px;color:var(--fg);background:var(--card);
  border:1px solid var(--line);border-radius:6px;padding:3px 8px;height:26px
}
button{cursor:pointer;font-weight:500}
button:hover{border-color:var(--steel)}
button.active{background:var(--elev);border-color:var(--steel);color:var(--steel);font-weight:600}
.seg{display:inline-flex;gap:2px;background:var(--card);border:1px solid var(--line);border-radius:6px;padding:2px}
.seg button{border:0;height:20px;padding:0 7px;border-radius:4px;background:transparent}
.seg button.active{background:var(--elev);color:var(--steel)}
.status{color:var(--mut);font-size:10.5px;margin-left:auto;white-space:nowrap}

.rings{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px;margin-bottom:8px}
.ring-card{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:8px 10px;display:flex;align-items:center;gap:10px;min-width:0}
.ring-svg{flex:none;width:52px;height:52px}
.ring-meta{min-width:0;flex:1}
.ring-k{font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:var(--mut)}
.ring-v{font-size:14px;font-weight:700;margin-top:1px}
.ring-u{font-size:10.5px;color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}

.alerts{display:flex;flex-wrap:wrap;gap:5px;margin-bottom:8px}
.chip{display:inline-flex;align-items:center;gap:4px;padding:2px 7px;border-radius:4px;font-size:10.5px;font-weight:600;border:1px solid var(--line);background:var(--card);color:var(--mut)}
.chip-ok{background:var(--jade-bg);color:var(--jade);border-color:var(--jade)}
.chip-warn{background:var(--gold-bg);color:var(--gold);border-color:var(--gold)}
.chip-danger{background:var(--danger-bg);color:var(--danger);border-color:var(--danger)}
.chip-info{background:var(--steel-bg);color:var(--steel);border-color:var(--steel)}

.kpis{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px;margin-bottom:8px}
.card{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:8px 10px;min-width:0}
.card .k{color:var(--mut);font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:.04em}
.card .v{font-size:17px;font-weight:700;margin-top:2px;line-height:1.15;letter-spacing:-.01em}
.card .u{font-size:10.5px;color:var(--mut);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.v-jade{color:var(--jade)}.v-steel{color:var(--steel)}

.sec{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:9px 10px;margin-bottom:8px}
.sec-h{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px}
.sec-t{font-size:10.5px;font-weight:600;color:var(--mut);text-transform:uppercase;letter-spacing:.04em}
.sec-m{font-size:10.5px;color:var(--mut)}
.mix-bar{display:flex;height:6px;border-radius:3px;overflow:hidden;background:var(--elev);gap:1px;margin-bottom:7px}
.mix-seg{height:100%;min-width:2px}
.c-jade{background:var(--jade)}.c-steel{background:var(--steel)}.c-amethyst{background:var(--amethyst)}.c-gold{background:var(--gold)}
.legend{display:grid;grid-template-columns:1fr 1fr;gap:4px 12px;font-size:11px}
.leg-i{display:flex;align-items:center;justify-content:space-between;gap:6px}
.leg-l{display:flex;align-items:center;gap:5px;color:var(--mut);min-width:0}
.dot{width:7px;height:7px;border-radius:2px;flex:none}
.latest-row{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px}
.badge{display:inline-block;padding:1px 6px;border-radius:4px;background:var(--elev);border:1px solid var(--line);font-family:ui-monospace,"Cascadia Code",Consolas,monospace;font-size:10.5px;color:var(--steel);max-width:170px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

.tabs{display:flex;gap:4px;border-bottom:1px solid var(--line);margin-bottom:8px;padding-bottom:6px;flex-wrap:wrap}
.tabs button{height:24px;padding:0 9px;border-radius:5px;border:1px solid transparent;background:transparent;color:var(--mut)}
.tabs button.active{background:var(--card);border-color:var(--line);color:var(--fg)}
.pane-hidden{display:none}

.svg-box{width:100%;overflow:hidden}
.svg-box svg{display:block;width:100%;height:auto}
.spark-lbl{display:flex;justify-content:space-between;font-size:10px;color:var(--mut);margin-top:3px}
.search-inp{width:100%;margin-bottom:7px}
ul{list-style:none;margin:0;padding:0}
li{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:5px 2px;border-bottom:1px solid var(--line-sub);font-size:11.5px;min-height:26px}
li:last-child{border-bottom:0}
.sess-item{cursor:pointer;border-radius:5px;padding:5px 6px}
.sess-item:hover{background:var(--elev)}
.sess-item.selected{background:var(--steel-bg);border-bottom-color:transparent}
.row-l{min-width:0;flex:1}
.row-t{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}
.row-s{display:block;font-size:10px;color:var(--mut);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.row-r{flex:none;text-align:right;font-weight:600;color:var(--fg)}
.row-rs{display:block;font-size:10px;color:var(--jade);font-weight:500}
.tbar-wrap{width:64px;height:5px;border-radius:3px;background:var(--elev);overflow:hidden;flex:none}
.tbar-fill{height:100%;background:var(--steel)}

.step-table{width:100%;border-collapse:collapse;font-size:11px}
.step-table th{position:sticky;top:0;background:var(--card);z-index:1;text-align:left;color:var(--mut);font-size:10px;font-weight:600;text-transform:uppercase;padding:4px 4px;border-bottom:1px solid var(--line)}
.step-table td{padding:4px 4px;border-bottom:1px solid var(--line-sub);vertical-align:middle}
.step-num{text-align:right;white-space:nowrap}
.tag-cp{display:inline-block;padding:0 4px;border-radius:3px;font-size:9.5px;font-weight:600;background:var(--gold-bg);color:var(--gold)}
.tag-miss{display:inline-block;padding:0 4px;border-radius:3px;font-size:9.5px;font-weight:600;background:var(--danger-bg);color:var(--danger)}
.empty{color:var(--mut);font-size:11.5px;padding:6px 0}
.foot{margin-top:10px;padding-top:8px;border-top:1px solid var(--line);color:var(--mut);font-size:10px}
.clickable{cursor:pointer}
.clickable:hover{border-color:var(--steel)}

@media (max-width:839px){
  body{padding:10px}
  .head{margin-bottom:6px}
  .bar{margin-bottom:8px}
  .tabs{margin-bottom:6px;padding-bottom:5px}
  .ring-card{padding:6px 8px;gap:8px}
  .ring-svg{width:40px;height:40px}
  .ring-v{font-size:13px}
  .alerts{margin-bottom:6px}
  .kpis{gap:6px;margin-bottom:6px}
  .card{padding:6px 8px}
  .card .v{font-size:15px}
  .sec{padding:7px 9px;margin-bottom:7px}
  #sessionsWrap{max-height:185px;overflow-y:auto}
  #stepsWrap{max-height:220px;overflow-y:auto}
  .cockpit.tab-overview .nt-sessions,.cockpit.tab-overview .nt-diet,.cockpit.tab-overview .nt-guard{display:none}
  .cockpit.tab-sessions .nt-overview,.cockpit.tab-sessions .nt-diet,.cockpit.tab-sessions .nt-guard{display:none}
  .cockpit.tab-diet .nt-overview,.cockpit.tab-diet .nt-sessions,.cockpit.tab-diet .nt-guard{display:none}
  .cockpit.tab-guard .nt-overview,.cockpit.tab-guard .nt-sessions,.cockpit.tab-guard .nt-diet{display:none}
}

@media (min-width:840px){
  body{padding:16px 20px}
  .tabs{display:none}
  .pane-hidden{display:block}
  .cockpit{display:grid;grid-template-columns:250px minmax(0,1fr) 330px;gap:12px;align-items:start}
  .col-left{grid-column:1;grid-row:1}
  .col-center{grid-column:2;grid-row:1}
  .col-right{grid-column:3;grid-row:1}
  .kpis{grid-template-columns:repeat(4,minmax(0,1fr))}
  #sessionsWrap{max-height:520px;overflow-y:auto}
  #stepsWrap{max-height:350px;overflow-y:auto}
  #pane-sessions .sec,#pane-guard .sec,#pane-diet .sec{margin-bottom:8px}
}
</style></head>
<body>
<div class="shell">
  <div class="head">
    <div class="head-l">
      <h1>Z-Token</h1>
      <div class="sub" id="winSub">Today (since 00:00) · updated ${updated}</div>
    </div>
    <span id="status" class="status"></span>
  </div>

  <div class="bar">
    <div class="seg" role="group" aria-label="Time window">
      <button id="win0" type="button" class="active">Today</button>
      <button id="win1" type="button">24h</button>
      <button id="win7" type="button">7d</button>
      <button id="win30" type="button">30d</button>
    </div>
    <button id="reload" type="button">Reload</button>
    <select id="interval" aria-label="Auto refresh interval">
      <option value="0">Auto: off</option>
      <option value="3000">Auto: 3s</option>
      <option value="5000">Auto: 5s</option>
      <option value="10000">Auto: 10s</option>
      <option value="30000">Auto: 30s</option>
    </select>
  </div>

  <div class="tabs" role="tablist" aria-label="Telemetry views">
    <button id="tab-overview" type="button" role="tab" class="active">Overview</button>
    <button id="tab-sessions" type="button" role="tab">Sessions</button>
    <button id="tab-diet" type="button" role="tab">Diet</button>
    <button id="tab-guard" type="button" role="tab">Guard</button>
  </div>

  <div id="cockpit" class="cockpit tab-overview">
    <div class="col-center">
      <div class="rings">
        <div class="ring-card" id="ringCtx">
          <div class="ring-svg" id="ringCtxSvg"></div>
          <div class="ring-meta">
            <div class="ring-k">Context Fill</div>
            <div class="ring-v" id="ringCtxVal">0%</div>
            <div class="ring-u" id="ringCtxSub">0 / 1.0M</div>
          </div>
        </div>
        <div class="ring-card" id="ringCache">
          <div class="ring-svg" id="ringCacheSvg"></div>
          <div class="ring-meta">
            <div class="ring-k">Cache Hit</div>
            <div class="ring-v v-jade" id="cacheHit">${u.available ? `${(Number(u.cacheHitRate || 0) * 100).toFixed(1)}%` : "0.0%"}</div>
            <div class="ring-u" id="cacheSaved">saved ${fmtApproxUsd(u.cacheSavedUsd || 0)}</div>
          </div>
        </div>
      </div>

      <div class="alerts" id="healthBar"></div>

      <div class="kpis nt-overview">
        <div class="card">
          <div class="k">Actual Tokens</div>
          <div class="v" id="actualTok">${u.available ? fmtTok(u.totalTokens || 0) : "0"}</div>
          <div class="u" id="actualSub">${fmtInt(u.sessions || 0)} sess · ${fmtInt(u.steps || 0)} steps</div>
        </div>
        <div class="card">
          <div class="k">Est. API Cost</div>
          <div class="v v-steel" id="estCost">${fmtApproxUsd(u.estCostUsd || 0)}</div>
          <div class="u" id="toolTotal">${fmtInt(u.toolCalls || 0)} tool calls</div>
        </div>
        <div class="card">
          <div class="k">Guard Kept Out</div>
          <div class="v v-jade" id="hero">${fmtTok(savedTok)}</div>
          <div class="u" id="heroSub">${fmtInt(m.blockedCalls || 0)} blocked call${m.blockedCalls === 1 ? "" : "s"}${u.available ? ` · ${u.savedVsUsedPct}% avoided` : ""}</div>
        </div>
        <div class="card">
          <div class="k">Session Tax</div>
          <div class="v" id="taxKpi">${fmtTok(d.estTokens || 0)}</div>
          <div class="u" id="taxSub">${fmtInt(d.skills || 0)} skills · per turn</div>
        </div>
      </div>

      <div class="sec nt-sessions">
        <div class="sec-h">
          <span class="sec-t">Context Growth</span>
          <span class="sec-m" id="ctxChartMeta">Select a session</span>
        </div>
        <div class="svg-box" id="ctxChartWrap"><div class="empty">Select a session to inspect turn-by-turn context growth.</div></div>
      </div>

      <div id="pane-overview" class="nt-overview">
        <div class="sec">
          <div class="sec-h">
            <span class="sec-t">Token Mix</span>
            <span class="sec-m" id="mixTotal">${u.available ? fmtTok(u.totalTokens || 0) : "0"} used</span>
          </div>
          <div class="mix-bar" id="mixBar"></div>
          <div class="legend" id="mixLegend"></div>
        </div>

        <div class="sec">
          <div class="sec-h">
            <span class="sec-t">Daily Volume</span>
            <span class="sec-m" id="dailyMeta">7d stacked</span>
          </div>
          <div class="svg-box" id="dailySpark"></div>
          <div class="spark-lbl" id="dailyLabels"></div>
        </div>

        <div class="sec clickable" id="latestCard" title="Inspect session steps">
          <div class="sec-h">
            <span class="sec-t">Latest Session</span>
            <span class="sec-m" id="latestAge">-</span>
          </div>
          <div class="latest-row">
            <span class="badge" id="latestModel">-</span>
            <span id="latestCtx" class="sec-m">ctx -</span>
          </div>
        </div>
      </div>
    </div>

    <div class="col-left">
      <div id="pane-sessions" class="pane-hidden nt-sessions">
        <div class="sec">
          <div class="sec-h"><span class="sec-t">Sessions</span><span class="sec-m">click to inspect</span></div>
          <input id="sessFilter" class="search-inp" type="text" placeholder="Filter session or model..." aria-label="Filter sessions">
          <div id="sessionsWrap"><div class="empty">No sessions in this period.</div></div>
        </div>
      </div>
    </div>

    <div class="col-right">
      <div class="sec nt-sessions">
        <div class="sec-h"><span class="sec-t">Step Inspector</span><span class="sec-m" id="stepsMeta">-</span></div>
        <div id="stepsWrap"><div class="empty">No steps loaded.</div></div>
      </div>

      <div class="sec nt-overview">
        <div class="sec-h"><span class="sec-t">Models</span><span class="sec-m">tok · cache · cost</span></div>
        <div id="modelsWrap">${modelRows ? `<ul>${modelRows}</ul>` : '<div class="empty">No local transcript calls in this period.</div>'}</div>
      </div>

      <div class="sec nt-diet">
        <div class="sec-h"><span class="sec-t">Top Tools</span><span class="sec-m">calls</span></div>
        <div id="toolsWrap"><div class="empty">No tool calls recorded.</div></div>
      </div>

      <div id="pane-diet" class="pane-hidden nt-diet">
        <div class="sec">
          <div class="sec-h"><span class="sec-t">Context Diet</span><span class="sec-m" id="dietSummary">${fmtTok(d.estTokens || 0)} tok/turn</span></div>
          <div id="dietWrap"><div class="empty">Scanning context diet...</div></div>
        </div>
      </div>

      <div id="pane-guard" class="pane-hidden nt-guard">
        <div class="kpis" style="grid-template-columns:minmax(0,1fr) minmax(0,1fr)">
          <div class="card"><div class="k">Blocks</div><div class="v" id="blocks">${fmtInt(m.blockedCalls || 0)}</div></div>
          <div class="card"><div class="k">Files</div><div class="v" id="files">${fmtInt(m.files || 0)}</div></div>
          <div class="card"><div class="k">Tool calls</div><div class="v" id="calls">${fmtInt(m.toolCalls || 0)}</div></div>
          <div class="card"><div class="k">Tool output</div><div class="v" id="output">${fmtTok((m.outChars || 0) / 3.6)}</div><div class="u">tokens</div></div>
        </div>
        <div class="sec">
          <div class="sec-h"><span class="sec-t">Blocked Recently</span><span class="sec-m">guard.mjs</span></div>
          <div id="recentWrap">${recentRows ? `<ul>${recentRows}</ul>` : '<div class="empty">Nothing blocked in this period.</div>'}</div>
        </div>
      </div>
    </div>
  </div>

  <div class="foot">Local transcript + context diet + ledger · zero background daemon</div>
</div>
<script>
(function () {
  var pending = {}, nextId = 1, target = window.parent, timer = null;
  var activeDays = 0, activeTab = "overview", inFlight = false, inFlightSession = false;
  var selectedSessionId = "", lastPanelData = null;

  function send(msg) { try { target.postMessage(msg, "*"); } catch (e) {} }
  function applyHostContext(ctx) {
    if (!ctx || typeof ctx !== "object") return;
    var root = document.documentElement;
    if (root && typeof root.setAttribute === "function" && ctx.theme) {
      root.setAttribute("data-theme", ctx.theme);
    }
    var vars = ctx.styles && ctx.styles.variables;
    if (vars && root && root.style && typeof root.style.setProperty === "function") {
      Object.keys(vars).forEach(function (k) { root.style.setProperty(k, vars[k]); });
    }
  }
  window.addEventListener("message", function (e) {
    var msg = e.data;
    if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") return;
    if (msg.method === "ui/notifications/host-context-changed") {
      applyHostContext(msg.params);
      return;
    }
    if (msg.id !== undefined && pending[msg.id]) {
      var p = pending[msg.id]; delete pending[msg.id];
      if (msg.error) p.reject(new Error(msg.error.message || "error")); else p.resolve(msg.result);
    }
  });
  function request(method, params) {
    return new Promise(function (resolve, reject) {
      var id = nextId++;
      pending[id] = { resolve: resolve, reject: reject };
      send({ jsonrpc: "2.0", id: id, method: method, params: params || {} });
      setTimeout(function () { if (pending[id]) { delete pending[id]; reject(new Error("timeout")); } }, 8000);
    });
  }
  function fmt(chars) { return fmtTok(chars / 3.6); }
  function fmtTok(t) {
    var raw = Number(t || 0);
    if (!isFinite(raw)) return "0";
    var sign = raw < 0 ? "-" : "";
    var v = Math.abs(raw);
    if (v >= 999950000000) {
      var tr = v / 1e12;
      return sign + (tr >= 100 ? tr.toFixed(0) : (tr >= 10 ? tr.toFixed(1) : tr.toFixed(2))) + "T";
    }
    if (v >= 999950000) {
      var bi = v / 1e9;
      return sign + (bi >= 100 ? bi.toFixed(0) : (bi >= 10 ? bi.toFixed(1) : bi.toFixed(2))) + "B";
    }
    if (v >= 999950) {
      var mi = v / 1e6;
      return sign + (mi >= 100 ? mi.toFixed(1) : mi.toFixed(2)) + "M";
    }
    if (v >= 1000) return sign + (v / 1000).toFixed(1) + "k";
    return sign + Math.round(v);
  }
  function fmtInt(n) {
    var raw = Math.round(Number(n || 0));
    if (!isFinite(raw)) return "0";
    return String(raw).replace(/\\B(?=(\\d{3})+(?!\\d))/g, ",");
  }
  function fmtUsd(u) {
    var v = Number(u || 0);
    if (!isFinite(v)) return "$0.00";
    var sign = v < 0 ? "-" : "";
    var abs = Math.abs(v);
    if (abs > 0 && abs < 0.01) return sign + "<$0.01";
    var fixed = abs.toFixed(2);
    var dot = fixed.indexOf(".");
    return sign + "$" + fixed.slice(0, dot).replace(/\\B(?=(\\d{3})+(?!\\d))/g, ",") + fixed.slice(dot);
  }
  function fmtApproxUsd(u) {
    var s = fmtUsd(u);
    return (s.indexOf("<") === 0 || s.indexOf("-<") === 0) ? s : "~" + s;
  }
  function fmtAgo(ms) {
    if (!ms) return "-";
    var diff = Math.max(0, Date.now() - Number(ms));
    var min = Math.floor(diff / 60000);
    if (min < 1) return "just now";
    if (min < 60) return min + "m ago";
    var hr = Math.floor(min / 60);
    if (hr < 24) return hr + "h ago";
    return Math.floor(hr / 24) + "d ago";
  }
  function esc(v) {
    return String(v || "").replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function setText(id, value) { var el = document.getElementById(id); if (el) el.textContent = value; }
  function setHtml(id, html) { var el = document.getElementById(id); if (el) el.innerHTML = html; }

  function renderRingSvg(pct, colorVar, labelText) {
    var clamped = Math.max(0, Math.min(100, Number(pct || 0)));
    var circ = 150.8;
    var offset = circ - (clamped / 100) * circ;
    return '<svg viewBox="0 0 64 64" width="52" height="52" aria-hidden="true">' +
      '<circle cx="32" cy="32" r="24" fill="none" stroke="var(--line)" stroke-width="5"/>' +
      '<circle cx="32" cy="32" r="24" fill="none" stroke="' + colorVar + '" stroke-width="5" stroke-linecap="round" ' +
      'stroke-dasharray="' + circ + '" stroke-dashoffset="' + offset.toFixed(1) + '" transform="rotate(-90 32 32)"/>' +
      '<text x="32" y="36" text-anchor="middle" fill="var(--fg)" font-size="13" font-weight="700">' + esc(labelText) + '</text>' +
      '</svg>';
  }

  function renderMix(u, savedTok) {
    var cRead = Number(u.cacheReadTokens || 0);
    var cIn = Number(u.inputTokens || 0);
    var cOut = Number(u.outputTokens || 0);
    var cSaved = Number(savedTok || 0);
    var sum = cRead + cIn + cOut + cSaved;
    setText("mixTotal", fmtTok(Number(u.totalTokens || 0)) + " used");
    if (sum <= 0) {
      setHtml("mixBar", "");
      setHtml("mixLegend", '<div class="empty">No token mix data yet.</div>');
      return;
    }
    var parts = [
      { label: "Cache Read", val: cRead, cls: "c-jade" },
      { label: "Uncached In", val: cIn, cls: "c-steel" },
      { label: "Output", val: cOut, cls: "c-amethyst" },
      { label: "Guard Saved", val: cSaved, cls: "c-gold" }
    ];
    setHtml("mixBar", parts.filter(function (p) { return p.val > 0; }).map(function (p) {
      var pct = Math.max(2, (p.val / sum) * 100);
      return '<div class="mix-seg ' + p.cls + '" style="width:' + pct.toFixed(1) + '%" title="' + esc(p.label + ": " + fmtTok(p.val)) + '"></div>';
    }).join(""));
    setHtml("mixLegend", parts.map(function (p) {
      return '<div class="leg-i"><span class="leg-l"><i class="dot ' + p.cls + '"></i>' + esc(p.label) + '</span><b>' + fmtTok(p.val) + '</b></div>';
    }).join(""));
  }

  function renderDailyChart(series) {
    setText("dailyMeta", series.length ? series.length + "d stacked" : "no trend");
    if (!series.length) {
      setHtml("dailySpark", '<div class="empty">No daily trend yet.</div>');
      setHtml("dailyLabels", "");
      return;
    }
    var W = 360, H = 72, padX = 4;
    var maxDay = Math.max.apply(null, [1].concat(series.map(function (s) { return Number(s.totalTokens || 0); })));
    var colW = (W - padX * 2) / series.length;
    var barW = Math.max(4, Math.floor(colW * 0.68));
    var rects = series.map(function (s, i) {
      var tot = Number(s.totalTokens || 0);
      var x = (padX + i * colW + (colW - barW) / 2).toFixed(1);
      var tip = s.date + ": " + fmtTok(tot) + " tok (cache " + fmtTok(s.cacheReadTokens) + ", in " + fmtTok(s.inputTokens) + ", out " + fmtTok(s.outputTokens) + ")";
      if (tot <= 0) {
        return '<g><title>' + esc(tip) + '</title><rect x="' + x + '" y="' + (H - 2) + '" width="' + barW + '" height="2" fill="var(--line)"/></g>';
      }
      var totH = Math.max(4, Math.round((tot / maxDay) * (H - 4)));
      var hCache = Math.round((Number(s.cacheReadTokens || 0) / tot) * totH);
      var hIn = Math.round((Number(s.inputTokens || 0) / tot) * totH);
      var hOut = Math.max(1, totH - hCache - hIn);
      var yCache = H - hCache;
      var yIn = yCache - hIn;
      var yOut = yIn - hOut;
      return '<g><title>' + esc(tip) + '</title>' +
        '<rect x="' + x + '" y="' + yCache + '" width="' + barW + '" height="' + hCache + '" fill="var(--jade)"/>' +
        '<rect x="' + x + '" y="' + yIn + '" width="' + barW + '" height="' + hIn + '" fill="var(--steel)"/>' +
        '<rect x="' + x + '" y="' + yOut + '" width="' + barW + '" height="' + hOut + '" fill="var(--amethyst)"/>' +
        '</g>';
    }).join("");
    setHtml("dailySpark", '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none">' + rects + '</svg>');
    setHtml("dailyLabels", "<span>" + esc(series[0].date.slice(5)) + "</span><span>" + esc(series[series.length - 1].date.slice(5)) + "</span>");
  }

  function renderSessionsList(d) {
    var u = (d && d.usage) || {};
    var sessions = u.recentSessions || [];
    var inp = document.getElementById("sessFilter");
    var q = inp ? String(inp.value || "").toLowerCase().trim() : "";
    var filtered = sessions.filter(function (s) {
      if (!q) return true;
      return String(s.fullId || s.id || "").toLowerCase().indexOf(q) !== -1 ||
        String(s.model || "").toLowerCase().indexOf(q) !== -1;
    });
    setHtml("sessionsWrap", filtered.length
      ? "<ul>" + filtered.map(function (s) {
          var isSel = selectedSessionId && selectedSessionId === s.fullId;
          var cpTxt = s.compactions ? " · " + s.compactions + " compact" : "";
          return '<li class="sess-item' + (isSel ? " selected" : "") + '" data-session-id="' + esc(s.fullId) + '">' +
            '<div class="row-l"><span class="row-t" title="' + esc(s.fullId) + '">' + esc(s.id) + " · " + esc(s.model) +
            '</span><span class="row-s">' + fmtInt(s.steps) + " steps" + cpTxt + " · " + fmtAgo(s.lastAt) + " · " + fmtApproxUsd(s.estCostUsd) +
            '</span></div><div class="row-r">' + fmtTok(s.totalTokens) +
            '<span class="row-rs">' + Math.round(Number(s.cacheHitRate || 0) * 100) + '% cache</span></div></li>';
        }).join("") + "</ul>"
      : '<div class="empty">No matching sessions in this period.</div>');
  }

  function renderSessionDetail(detail) {
    if (!detail || !detail.available) {
      setText("ctxChartMeta", "Unavailable");
      setHtml("ctxChartWrap", '<div class="empty">Session transcript unavailable.</div>');
      setText("stepsMeta", "-");
      setHtml("stepsWrap", '<div class="empty">No step details.</div>');
      return;
    }
    var steps = detail.steps || [];
    var limit = Math.max(1, Number(detail.contextLimit || 1000000));
    var maxY = Math.max(limit * 0.25, Number(detail.maxPromptTokens || 0), 1000);
    if (maxY > limit) maxY = Math.max(maxY, limit);
    setText("ctxChartMeta", detail.convId.slice(0, 8) + " · peak " + fmtTok(detail.maxPromptTokens) + " / " + fmtTok(limit) +
      (detail.compactions ? " · " + detail.compactions + " compact" : ""));

    if (steps.length) {
      var W = 420, H = 108, pL = 4, pR = 4, pT = 8, pB = 14;
      var innerW = W - pL - pR, innerH = H - pT - pB;
      var pts = steps.map(function (st, i) {
        var x = steps.length === 1 ? pL + innerW / 2 : pL + (i / (steps.length - 1)) * innerW;
        var y = pT + innerH - Math.min(1, Number(st.promptTokens || 0) / maxY) * innerH;
        return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), st: st };
      });
      var polyPts = pts.map(function (p) { return p.x + "," + p.y; }).join(" ");
      var areaPts = pts[0].x + "," + (pT + innerH) + " " + polyPts + " " + pts[pts.length - 1].x + "," + (pT + innerH);
      var warnY = pT + innerH - Math.min(1, (limit * 0.7) / maxY) * innerH;
      var warnLine = (limit * 0.7 <= maxY * 1.1)
        ? '<line x1="' + pL + '" y1="' + warnY.toFixed(1) + '" x2="' + (W - pR) + '" y2="' + warnY.toFixed(1) + '" stroke="var(--gold)" stroke-width="1" stroke-dasharray="3 3" opacity="0.7"/>'
        : "";
      var dots = pts.filter(function (p) { return p.st.isCheckpoint || p.st.isCacheMiss; }).map(function (p) {
        var col = p.st.isCheckpoint ? "var(--gold)" : "var(--danger)";
        var kind = p.st.isCheckpoint ? "COMPACT" : "CACHE MISS";
        var tip = "Step #" + p.st.idx + " (" + kind + "): ctx " + fmtTok(p.st.promptTokens) + " · cache " + Math.round((p.st.cacheHitRate || 0) * 100) + "%";
        return '<circle cx="' + p.x + '" cy="' + p.y + '" r="3.2" fill="' + col + '" stroke="var(--card)" stroke-width="1"><title>' + esc(tip) + '</title></circle>';
      }).join("");
      setHtml("ctxChartWrap",
        '<svg viewBox="0 0 ' + W + ' ' + H + '">' +
        '<line x1="' + pL + '" y1="' + (pT + innerH) + '" x2="' + (W - pR) + '" y2="' + (pT + innerH) + '" stroke="var(--line)" stroke-width="1"/>' +
        warnLine +
        '<polygon points="' + areaPts + '" fill="var(--steel)" opacity="0.14"/>' +
        '<polyline points="' + polyPts + '" fill="none" stroke="var(--steel)" stroke-width="1.8" stroke-linejoin="round"/>' +
        dots +
        '<text x="' + pL + '" y="' + (H - 2) + '" fill="var(--mut)" font-size="9">step #' + steps[0].idx + '</text>' +
        '<text x="' + (W - pR) + '" y="' + (H - 2) + '" text-anchor="end" fill="var(--mut)" font-size="9">step #' + steps[steps.length - 1].idx + (detail.truncated ? ' (latest ' + steps.length + ')' : '') + '</text>' +
        '</svg>'
      );
    } else {
      setHtml("ctxChartWrap", '<div class="empty">No token steps in transcript.</div>');
    }

    setText("stepsMeta", fmtInt(steps.length) + " / " + fmtInt(detail.totalSteps) + " steps");
    var recentSteps = steps.slice(-20).reverse();
    setHtml("stepsWrap", recentSteps.length
      ? '<table class="step-table"><thead><tr><th>#</th><th>Model</th><th class="step-num">Ctx</th><th class="step-num">Cache</th><th class="step-num">Out</th></tr></thead><tbody>' +
        recentSteps.map(function (st) {
          var badge = st.isCheckpoint ? ' <span class="tag-cp">CP</span>' : (st.isCacheMiss ? ' <span class="tag-miss">MISS</span>' : "");
          var toolInfo = st.tools && st.tools.length ? ' · ' + st.tools.slice(0, 2).join(", ") : "";
          return '<tr title="' + esc(st.model + toolInfo) + '">' +
            '<td>' + fmtInt(st.idx) + badge + '</td>' +
            '<td class="row-t" style="max-width:110px">' + esc(st.model) + '</td>' +
            '<td class="step-num">' + fmtTok(st.promptTokens) + '</td>' +
            '<td class="step-num">' + Math.round((st.cacheHitRate || 0) * 100) + '%</td>' +
            '<td class="step-num">' + fmtTok(st.outputTokens) + '</td>' +
            '</tr>';
        }).join("") + '</tbody></table>'
      : '<div class="empty">No steps recorded.</div>');
  }

  function loadSession(sessionId) {
    if (!sessionId || inFlightSession) return Promise.resolve();
    selectedSessionId = sessionId;
    if (lastPanelData) renderSessionsList(lastPanelData);
    inFlightSession = true;
    return request("tools/call", { name: "diet", arguments: { scope: "session", sessionId: sessionId } })
      .then(function (r) {
        inFlightSession = false;
        var detail = r && (r.structuredContent || r.structured_content);
        if (detail) renderSessionDetail(detail);
      })
      .catch(function () { inFlightSession = false; });
  }

  function render(d) {
    lastPanelData = d;
    var u = d.usage || {};
    var diet = d.diet || {};
    var savedTok = Math.round(Number(d.blockedBytes || 0) / 3.6);
    var winLabel = (d.days === 0) ? "Today (since 00:00)" : ((d.days === 30) ? "Last 30 days" : ((d.days === 7) ? "Last 7 days" : "Last 24 hours"));
    setText("winSub", winLabel + " · updated " + new Date(d.updatedAt || Date.now()).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
    setText("hero", fmt(d.blockedBytes));
    setText("heroSub", fmtInt(d.blockedCalls) + " blocked" +
      (d.avgBytes > 0 ? " · avg " + fmt(d.avgBytes) : "") +
      (u.available ? " · " + Number(u.savedVsUsedPct || 0).toFixed(1) + "% avoided" : " · upper bound"));
    setText("actualTok", u.available ? fmtTok(u.totalTokens || 0) : "0");
    var avgStep = u.avgTokensPerStep ? " · avg " + fmtTok(u.avgTokensPerStep) + "/step" : "";
    setText("actualSub", fmtInt(u.sessions || 0) + " sess · " + fmtInt(u.steps || 0) + " steps" + avgStep);
    var cachePct = u.available ? Number(u.cacheHitRate || 0) * 100 : 0;
    setText("cacheHit", cachePct.toFixed(1) + "%");
    setText("cacheSaved", "saved " + fmtApproxUsd(u.cacheSavedUsd) + " via cache");
    setText("estCost", fmtApproxUsd(u.estCostUsd));
    setText("toolTotal", fmtInt(u.toolCalls || 0) + " tool calls");
    setText("taxKpi", fmtTok(diet.estTokens || 0));
    setText("taxSub", fmtInt(diet.skills || 0) + " skills · per turn");

    var latest = u.latestSession || null;
    var ctxLast = latest ? Number(latest.lastPromptTokens || 0) : 0;
    var ctxLim = latest ? Math.max(1, Number(latest.contextLimit || 1000000)) : 1000000;
    var ctxPct = Math.min(100, (ctxLast / ctxLim) * 100);
    var ctxColor = ctxPct >= 85 ? "var(--danger)" : (ctxPct >= 70 ? "var(--gold)" : "var(--steel)");
    var cacheColor = cachePct >= 85 ? "var(--jade)" : (cachePct >= 60 ? "var(--gold)" : "var(--danger)");
    setHtml("ringCtxSvg", renderRingSvg(ctxPct, ctxColor, Math.round(ctxPct) + "%"));
    setText("ringCtxVal", fmtTok(ctxLast));
    setText("ringCtxSub", "of " + fmtTok(ctxLim) + (latest ? " (" + esc(latest.id) + ")" : ""));
    setHtml("ringCacheSvg", renderRingSvg(cachePct, cacheColor, Math.round(cachePct) + "%"));

    var alerts = d.healthAlerts || [];
    setHtml("healthBar", alerts.length
      ? alerts.map(function (a) {
          var cls = a.level === "danger" ? "chip-danger" : (a.level === "warn" ? "chip-warn" : (a.level === "ok" ? "chip-ok" : "chip-info"));
          return '<span class="chip ' + cls + '">' + esc(a.message) + '</span>';
        }).join("")
      : '<span class="chip chip-ok">Healthy · Cache & Context nominal</span>');

    renderMix(u, savedTok);
    renderDailyChart(u.dailySeries || []);

    if (latest) {
      setText("latestModel", latest.model || "unknown");
      setText("latestAge", (latest.id || "") + " · " + fmtAgo(latest.lastAt));
      setText("latestCtx", "ctx " + fmtTok(latest.lastPromptTokens) + " · peak " + fmtTok(latest.maxPromptTokens));
    } else {
      setText("latestModel", "no active session");
      setText("latestAge", "-");
      setText("latestCtx", "ctx -");
    }

    var models = u.byModel || [];
    setHtml("modelsWrap", models.length
      ? "<ul>" + models.map(function (mod) {
          return '<li><div class="row-l"><span class="row-t" title="' + esc(mod.model) + '">' + esc(mod.model) +
            '</span><span class="row-s">' + fmtInt(mod.steps || 0) + " steps · " + fmtApproxUsd(mod.estCostUsd) +
            '</span></div><div class="row-r">' + fmtTok(mod.totalTokens) +
            '<span class="row-rs">' + Math.round(Number(mod.cacheHitRate || 0) * 100) + '% cache</span></div></li>';
        }).join("") + "</ul>"
      : '<div class="empty">No local transcript calls in this period.</div>');

    var tools = u.byTool || [];
    var maxTool = Math.max.apply(null, [1].concat(tools.map(function (t) { return Number(t.calls || 0); })));
    setHtml("toolsWrap", tools.length
      ? "<ul>" + tools.map(function (t) {
          var w = Math.max(4, Math.round((Number(t.calls || 0) / maxTool) * 100));
          return '<li><div class="row-l"><span class="row-t">' + esc(t.tool) +
            '</span></div><div class="tbar-wrap"><div class="tbar-fill" style="width:' + w + '%"></div></div><div class="row-r">' + fmtInt(t.calls) + "</div></li>";
        }).join("") + "</ul>"
      : '<div class="empty">No tool calls recorded.</div>');

    setText("dietSummary", fmtTok(diet.estTokens || 0) + " tok/turn (" + fmtInt(diet.skills || 0) + " skills)");
    var dGroups = diet.groups || [];
    setHtml("dietWrap", dGroups.length
      ? "<ul>" + dGroups.slice(0, 6).map(function (g) {
          return '<li><div class="row-l"><span class="row-t">' + esc(g.label) + '</span><span class="row-s">' + fmtInt(g.items || 0) + ' items</span></div><div class="row-r">' + fmtTok(g.tokens) + '</div></li>';
        }).join("") + "</ul>"
      : '<div class="empty">No permanent context diet items detected.</div>');

    renderSessionsList(d);

    setText("blocks", Number(d.blockedCalls || 0) >= 1000 ? fmtInt(d.blockedCalls) : d.blockedCalls);
    setText("files", Number(d.files || 0) >= 1000 ? fmtInt(d.files) : d.files);
    setText("calls", Number(d.toolCalls || 0) >= 1000 ? fmtInt(d.toolCalls) : d.toolCalls);
    setText("output", fmt(d.outChars));
    setHtml("recentWrap", (!d.recent || !d.recent.length)
      ? '<div class="empty">Nothing blocked in this period.</div>'
      : "<ul>" + d.recent.map(function (r) {
          var size = r.bytes > 0 ? fmt(r.bytes) : "-";
          return '<li><div class="row-l"><span class="row-t" title="' + esc(r.label) + '">' + esc(r.label) + '</span></div><div class="row-r">' + size + "</div></li>";
        }).join("") + "</ul>");
    setText("status", "updated " + new Date(d.updatedAt || Date.now()).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }));

    if (!selectedSessionId && latest && latest.fullId) {
      loadSession(latest.fullId);
    }
  }

  function refresh() {
    if (inFlight) return Promise.resolve();
    inFlight = true;
    return request("tools/call", { name: "diet", arguments: { scope: "panel", days: activeDays } })
      .then(function (r) {
        inFlight = false;
        var d = r && (r.structuredContent || r.structured_content);
        if (d) render(d); else setText("status", "no data");
      })
      .catch(function () {
        inFlight = false;
        setText("status", "reload failed");
      });
  }
  function setActiveWindow(days) {
    activeDays = days;
    [0, 1, 7, 30].forEach(function (d) {
      var btn = document.getElementById("win" + d);
      if (btn) btn.className = (d === days) ? "active" : "";
    });
    inFlight = false;
    refresh();
  }
  function setActiveTab(tab) {
    activeTab = tab;
    var cp = document.getElementById("cockpit");
    if (cp) cp.className = "cockpit tab-" + tab;
    ["overview", "sessions", "diet", "guard"].forEach(function (t) {
      var btn = document.getElementById("tab-" + t);
      var pane = document.getElementById("pane-" + t);
      if (btn) btn.className = (t === tab) ? "active" : "";
      if (pane) pane.className = (t === tab) ? "" : "pane-hidden";
    });
    sizeChanged();
  }
  function applyInterval(ms) {
    if (timer) { clearInterval(timer); timer = null; }
    if (ms > 0) {
      timer = setInterval(function () {
        if (typeof document.hidden === "boolean" && document.hidden) return;
        refresh();
      }, ms);
    }
  }
  function sizeChanged() {
    send({ jsonrpc: "2.0", method: "ui/notifications/size-changed", params: {
      width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight
    }});
  }
  [0, 1, 7, 30].forEach(function (d) {
    var btn = document.getElementById("win" + d);
    if (btn) btn.addEventListener("click", function () { setActiveWindow(d); });
  });
  ["overview", "sessions", "diet", "guard"].forEach(function (t) {
    var btn = document.getElementById("tab-" + t);
    if (btn) btn.addEventListener("click", function () { setActiveTab(t); });
  });
  var latestCard = document.getElementById("latestCard");
  if (latestCard && typeof latestCard.addEventListener === "function") {
    latestCard.addEventListener("click", function () { setActiveTab("sessions"); });
  }
  var sWrap = document.getElementById("sessionsWrap");
  if (sWrap && typeof sWrap.addEventListener === "function") {
    sWrap.addEventListener("click", function (ev) {
      var node = ev && ev.target;
      while (node && node !== sWrap) {
        var sid = typeof node.getAttribute === "function" ? node.getAttribute("data-session-id") : "";
        if (sid) { loadSession(sid); return; }
        node = node.parentNode;
      }
    });
  }
  var sFilter = document.getElementById("sessFilter");
  if (sFilter && typeof sFilter.addEventListener === "function") {
    sFilter.addEventListener("input", function () {
      if (lastPanelData) renderSessionsList(lastPanelData);
    });
  }
  var reload = document.getElementById("reload");
  if (reload) reload.addEventListener("click", refresh);
  var sel = document.getElementById("interval");
  if (sel) {
    try { var saved = localStorage.getItem("tokenDietInterval"); if (saved) sel.value = saved; } catch (e) {}
    applyInterval(Number(sel.value) || 0);
    sel.addEventListener("change", function () {
      var ms = Number(sel.value) || 0;
      try { localStorage.setItem("tokenDietInterval", String(ms)); } catch (e) {}
      applyInterval(ms);
      if (ms > 0) refresh();
    });
  }
  request("ui/initialize", {
    appInfo: { name: "z-token", version: "${version}" },
    appCapabilities: {},
    protocolVersion: "2025-11-21"
  }).then(function (initRes) {
    if (initRes && initRes.hostContext) applyHostContext(initRes.hostContext);
    send({ jsonrpc: "2.0", method: "ui/notifications/initialized", params: {} });
    sizeChanged();
    window.addEventListener("resize", sizeChanged);
    refresh();
  }).catch(function () {
    setText("status", "host bridge unavailable");
  });
})();
</script>
</body></html>`;
}

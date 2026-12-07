// Static client assets for dashboard.mjs, kept verbatim (template literal) so the rendered HTML is unchanged.

export const DASHBOARD_CSS = `    body {
      background-color: var(--background, hsl(224 71% 4%));
      color: var(--foreground, hsl(210 40% 98%));
      margin: 0;
    }
    .surface-card {
      background-color: var(--card, hsl(222 47% 9%));
      border: 1px solid var(--border, hsl(217 33% 18%));
    }
    .surface-subtle {
      background-color: var(--sidebar, hsl(222 47% 7%));
      border: 1px solid var(--border, hsl(217 33% 16%));
    }
    .muted-text {
      color: var(--muted-foreground, hsl(215 20% 65%));
    }
    .bar-saved {
      background-color: hsl(158 64% 45%);
    }
    .bar-tool {
      background-color: hsl(217 91% 60%);
    }
    .bar-cache {
      background-color: hsl(152 46% 48%);
    }
    .bar-input {
      background-color: hsl(214 55% 55%);
    }
    .bar-output {
      background-color: hsl(268 42% 60%);
    }
    .bar-gold {
      background-color: hsl(40 52% 54%);
    }
    :focus-visible {
      outline: 2px solid var(--brand-primary, hsl(214 55% 55%));
      outline-offset: 2px;
    }
    @media (prefers-reduced-motion: reduce) {
      * {
        transition: none !important;
      }
    }`;

export const DASHBOARD_CLIENT_JS = `    let activeWindow = "d30";
    let currentUiState = "populated";

    function fmtTok(n) {
      const raw = Number(n || 0);
      if (!Number.isFinite(raw)) return "0";
      const sign = raw < 0 ? "-" : "";
      const v = Math.abs(raw);
      if (v >= 999_950_000_000) {
        const t = v / 1e12;
        return sign + (t >= 100 ? t.toFixed(0) : (t >= 10 ? t.toFixed(1) : t.toFixed(2))) + "T";
      }
      if (v >= 999_950_000) {
        const b = v / 1e9;
        return sign + (b >= 100 ? b.toFixed(0) : (b >= 10 ? b.toFixed(1) : b.toFixed(2))) + "B";
      }
      if (v >= 999_950) {
        const m = v / 1e6;
        return sign + (m >= 100 ? m.toFixed(1) : m.toFixed(2)) + "M";
      }
      if (v >= 1_000) return sign + (v / 1_000).toFixed(1) + "k";
      return sign + Math.round(v);
    }

    function fmtInt(n) {
      const raw = Math.round(Number(n || 0));
      if (!Number.isFinite(raw)) return "0";
      return String(raw).replace(/\\B(?=(\\d{3})+(?!\\d))/g, ",");
    }

    function fmtUsd(n) {
      const v = Number(n || 0);
      if (!Number.isFinite(v)) return "$0.00";
      const sign = v < 0 ? "-" : "";
      const abs = Math.abs(v);
      if (abs < 0.01 && abs > 0) return sign + "<$0.01";
      const fixed = abs.toFixed(2);
      const dot = fixed.indexOf(".");
      return sign + "$" + fixed.slice(0, dot).replace(/\\B(?=(\\d{3})+(?!\\d))/g, ",") + fixed.slice(dot);
    }

    function esc(s) {
      return String(s || "").replace(/[&<>"']/g, function (c) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
      });
    }

    function switchState(state) {
      currentUiState = state;
      const sel = document.getElementById("ui-state-select");
      if (sel && sel.value !== state) sel.value = state;
      ["populated", "loading", "empty", "error"].forEach(function (s) {
        const el = document.getElementById("state-" + s);
        if (el) el.classList.toggle("hidden", s !== state);
      });
    }

    function setWindow(winKey) {
      activeWindow = winKey;
      ["today", "d1", "d7", "d30", "all"].forEach(function (k) {
        const btn = document.getElementById("win-" + k);
        if (!btn) return;
        if (k === winKey) {
          btn.className = "px-2.5 py-1 rounded font-medium bg-blue-600 text-white transition";
        } else {
          btn.className = "px-2.5 py-1 rounded font-medium muted-text hover:opacity-90 transition";
        }
      });
      renderAll();
    }

    function effectiveRatePer1M(model, cacheRatio) {
      return (1 - cacheRatio) * model.inputPer1M + cacheRatio * model.cachedInputPer1M;
    }

    function recalculateEconomics() {
      const w = METRICS.windows[activeWindow] || METRICS.windows.d30;
      const modelKey = document.getElementById("sim-model").value || "carbon";
      const turns = Number(document.getElementById("sim-turns").value || 10);
      const cacheRatio = Number(document.getElementById("sim-cache").value || 0.9);

      const models = METRICS.costModels || {};
      const activeModel = models[modelKey] || models.carbon;

      // Turn 1 pays uncached input rate; subsequent (turns - 1) pay blended cached rate
      const blendedFollowup = effectiveRatePer1M(activeModel, cacheRatio);
      const compoundedSavedUsd =
        (w.savedTokens / 1_000_000) *
        (activeModel.inputPer1M + Math.max(0, turns - 1) * blendedFollowup);

      document.getElementById("kpi-saved-usd").textContent = fmtUsd(compoundedSavedUsd);
      document.getElementById("kpi-usd-sub").textContent =
        activeModel.name + " · " + turns + "x turns (" + Math.round(cacheRatio * 100) + "% cache)";

      const grid = document.getElementById("model-comparison-grid");
      grid.innerHTML = Object.values(models)
        .map(function (m) {
          const isSelected = m.id === modelKey;
          const followup = effectiveRatePer1M(m, cacheRatio);
          const saved =
            (w.savedTokens / 1_000_000) * (m.inputPer1M + Math.max(0, turns - 1) * followup);
          // Cost of permanent session tax across 300 sessions/month (each averaging N turns)
          const monthlyTaxUsd =
            ((METRICS.diet.estTokens || 0) / 1_000_000) *
            300 *
            (m.inputPer1M + Math.max(0, turns - 1) * followup);

          return (
            '<div class="surface-subtle rounded-lg p-3 space-y-1 ' +
            (isSelected ? "ring-1 ring-blue-500" : "") +
            '">' +
            '<div class="flex items-center justify-between">' +
            '<span class="font-semibold text-xs">' + esc(m.name) + "</span>" +
            '<span class="text-emerald-400 font-bold tabular-nums text-sm">' + fmtUsd(saved) + " saved</span>" +
            "</div>" +
            '<div class="muted-text text-xs">' + esc(m.note) + "</div>" +
            '<div class="pt-1 text-xs flex justify-between border-t border-[var(--border,hsl(217_33%_18%))]">' +
            '<span class="muted-text">Diet tax (300 sess/mo):</span>' +
            '<span class="font-mono text-amber-400">' + fmtUsd(monthlyTaxUsd) + "/mo</span>" +
            "</div>" +
            "</div>"
          );
        })
        .join("");
    }

    function renderBlocksTable() {
      const w = METRICS.windows[activeWindow] || METRICS.windows.d30;
      const q = (document.getElementById("block-filter-input").value || "").toLowerCase().trim();
      const rows = (w.recentBlocks || []).filter(function (b) {
        if (!q) return true;
        return (
          b.file.toLowerCase().includes(q) ||
          b.event.toLowerCase().includes(q) ||
          b.reason.toLowerCase().includes(q)
        );
      });

      const tbody = document.getElementById("blocks-table-body");
      if (rows.length === 0) {
        tbody.innerHTML =
          '<tr><td colspan="5" class="py-4 text-center muted-text">No blocked calls matching current filter in this time window.</td></tr>';
        return;
      }

      tbody.innerHTML = rows
        .map(function (r) {
          const dt = new Date(r.at);
          const stamp = dt.toLocaleDateString() + " " + dt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
          return (
            '<tr class="hover:opacity-90">' +
            '<td class="py-2 pr-3 whitespace-nowrap muted-text tabular-nums">' + esc(stamp) + "</td>" +
            '<td class="py-2 px-3"><span class="px-2 py-0.5 rounded bg-amber-500/15 text-amber-400 border border-amber-500/30 font-mono text-xs">' +
            esc(r.event) +
            "</span></td>" +
            '<td class="py-2 px-3 font-mono font-medium">' + esc(r.file) + "</td>" +
            '<td class="py-2 px-3 text-right font-semibold text-emerald-400 tabular-nums">' +
            (r.tokens > 0 ? fmtTok(r.tokens) + " tok" : "guard") +
            "</td>" +
            '<td class="py-2 pl-3 muted-text truncate max-w-md" title="' + esc(r.reason) + '">' + esc(r.reason) + "</td>" +
            "</tr>"
          );
        })
        .join("");
    }

    function renderSessionsTable() {
      const u = METRICS.usage || { available: false, windows: {} };
      const uw = (u.windows && u.windows[activeWindow]) || null;
      const tbody = document.getElementById("sessions-table-body");
      if (!tbody) return;
      const q = (document.getElementById("session-filter-input")?.value || "").toLowerCase().trim();
      const rows = (uw && uw.recentSessions ? uw.recentSessions : []).filter(function (s) {
        if (!q) return true;
        return (
          String(s.fullId || s.id || "").toLowerCase().includes(q) ||
          String(s.model || "").toLowerCase().includes(q)
        );
      });
      if (rows.length === 0) {
        tbody.innerHTML =
          '<tr><td colspan="9" class="py-4 text-center muted-text">No sessions matching current filter in this window.</td></tr>';
        return;
      }
      tbody.innerHTML = rows.map(function (s) {
        const dt = s.lastAt ? new Date(s.lastAt) : null;
        const stamp = dt ? dt.toLocaleDateString() + " " + dt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "-";
        const cmpBadge = (s.compactions || 0) > 0
          ? '<span class="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400 border border-amber-500/30 text-xs">' + s.compactions + "</span>"
          : '<span class="muted-text">0</span>';
        return (
          '<tr class="hover:opacity-90">' +
          '<td class="py-2 pr-3 font-mono font-medium" title="' + esc(s.fullId) + '">' + esc(s.id) + "</td>" +
          '<td class="py-2 px-3 font-mono">' + esc(s.model) + "</td>" +
          '<td class="py-2 px-3 text-right tabular-nums">' + fmtInt(s.steps || 0) + "</td>" +
          '<td class="py-2 px-3 text-right tabular-nums">' + cmpBadge + "</td>" +
          '<td class="py-2 px-3 text-right tabular-nums muted-text">' + fmtTok(s.lastPromptTokens) + " / " + fmtTok(s.maxPromptTokens) + "</td>" +
          '<td class="py-2 px-3 text-right tabular-nums font-medium">' + fmtTok(s.totalTokens) + "</td>" +
          '<td class="py-2 px-3 text-right tabular-nums text-emerald-400">' + ((s.cacheHitRate || 0) * 100).toFixed(1) + "%</td>" +
          '<td class="py-2 px-3 text-right tabular-nums">' + fmtUsd(s.estCostUsd) + "</td>" +
          '<td class="py-2 pl-3 text-right whitespace-nowrap muted-text tabular-nums">' + esc(stamp) + "</td>" +
          "</tr>"
        );
      }).join("");
    }

    function clearBlockFilter() {
      const inp = document.getElementById("block-filter-input");
      if (inp) inp.value = "";
      switchState("populated");
      renderBlocksTable();
    }

    function renderAll() {
      const w = METRICS.windows[activeWindow] || METRICS.windows.d30;
      const u = METRICS.usage || { available: false, windows: {} };
      const uw = (u.windows && u.windows[activeWindow]) || null;
      const hasUsage = Boolean(u.available && uw && (uw.steps > 0 || uw.totalTokens > 0));

      if (w.blockedCalls === 0 && w.toolCalls === 0 && !hasUsage) {
        const winTxt = activeWindow === "today" ? "today (since 00:00)" : "the " + activeWindow.replace("d", "") + "-day window";
        document.getElementById("empty-title").textContent =
          "No guard blocks or compact tool calls in " + winTxt;
        switchState("empty");
        return;
      }
      if (currentUiState === "empty") {
        switchState("populated");
      }

      // Render Actual Usage & Model Breakdown
      const usageSubEl = document.getElementById("usage-source-sub");
      const roiBadgeEl = document.getElementById("usage-roi-badge");
      if (u.available && uw) {
        usageSubEl.textContent =
          fmtInt(u.sessionsTotal || 0) + " local transcripts (" + fmtInt(u.cachedFiles || 0) + " cached, " + fmtInt(u.parsedFiles || 0) + " parsed)" + (u.partial ? " · partial cold scan" : "");
        document.getElementById("usage-total-tokens").textContent = fmtTok(uw.totalTokens);
        document.getElementById("usage-token-split").textContent =
          "in " + fmtTok(uw.inputTokens) + " · out " + fmtTok(uw.outputTokens);
        document.getElementById("usage-cache-hit").textContent =
          ((uw.cacheHitRate || 0) * 100).toFixed(1) + "%";
        document.getElementById("usage-cache-saved").textContent =
          "saved " + fmtUsd(uw.cacheSavedUsd || 0) + " via cache";
        document.getElementById("usage-cache-tokens").textContent =
          fmtTok(uw.cacheReadTokens) + " cached read";
        document.getElementById("usage-est-cost").textContent = fmtUsd(uw.estCostUsd);
        const roiDenom = (w.savedTokens || 0) + (uw.totalTokens || 0);
        const avoidedPct = roiDenom > 0 ? ((w.savedTokens / roiDenom) * 100).toFixed(1) : "0.0";
        roiBadgeEl.textContent = "ROI: " + avoidedPct + "% avoided";
        document.getElementById("usage-roi-sub").textContent =
          fmtTok(w.savedTokens) + " saved vs " + fmtTok(uw.totalTokens) + " used";
        document.getElementById("usage-sessions-steps").textContent =
          fmtInt(uw.sessions || 0) + " / " + fmtInt(uw.steps || 0);
        document.getElementById("usage-avg-step").textContent =
          fmtInt(uw.toolCalls || 0) + " tools · avg " + fmtTok(uw.avgTokensPerStep || 0) + "/step";

        const mixTotal = (uw.cacheReadTokens || 0) + (uw.inputTokens || 0) + (uw.outputTokens || 0) + (w.savedTokens || 0);
        const mixParts = [
          { label: "Cache Read", val: uw.cacheReadTokens || 0, cls: "bar-cache" },
          { label: "Uncached Input", val: uw.inputTokens || 0, cls: "bar-input" },
          { label: "Output", val: uw.outputTokens || 0, cls: "bar-output" },
          { label: "Guard Saved", val: w.savedTokens || 0, cls: "bar-gold" },
        ];
        document.getElementById("usage-mix-bar").innerHTML = mixTotal > 0
          ? mixParts.filter(function (p) { return p.val > 0; }).map(function (p) {
              const pct = Math.max(1.5, (p.val / mixTotal) * 100);
              return '<div class="h-full ' + p.cls + '" style="width:' + pct.toFixed(1) + '%" title="' + esc(p.label + ": " + fmtTok(p.val)) + '"></div>';
            }).join("")
          : "";
        document.getElementById("usage-mix-legend").innerHTML = mixParts.map(function (p) {
          const share = mixTotal > 0 ? ((p.val / mixTotal) * 100).toFixed(1) : "0.0";
          return '<span class="inline-flex items-center gap-1.5"><span class="inline-block w-2 h-2 rounded-xs ' + p.cls + '"></span><span class="muted-text">' + esc(p.label) + ':</span> <span class="font-medium">' + fmtTok(p.val) + ' (' + share + '%)</span></span>';
        }).join("");

        const modelsBody = document.getElementById("usage-models-body");
        const modelsList = uw.byModel || [];
        modelsBody.innerHTML = modelsList.length
          ? modelsList.map(function (m) {
              return (
                "<tr>" +
                '<td class="py-1.5 pr-3 font-mono font-medium">' + esc(m.model) + "</td>" +
                '<td class="py-1.5 px-3 text-right tabular-nums">' + fmtInt(m.steps || 0) + "</td>" +
                '<td class="py-1.5 px-3 text-right tabular-nums">' + fmtTok(m.inputTokens) + "</td>" +
                '<td class="py-1.5 px-3 text-right tabular-nums text-emerald-400">' + ((m.cacheHitRate || 0) * 100).toFixed(1) + "%</td>" +
                '<td class="py-1.5 px-3 text-right tabular-nums">' + fmtTok(m.outputTokens) + "</td>" +
                '<td class="py-1.5 pl-3 text-right tabular-nums font-medium">' + fmtUsd(m.estCostUsd) + "</td>" +
                "</tr>"
              );
            }).join("")
          : '<tr><td colspan="6" class="py-3 muted-text">No model calls in selected window.</td></tr>';

        const toolsWrap = document.getElementById("usage-tools-pills");
        const toolsList = (uw.byTool || []).slice(0, 8);
        const maxToolCalls = Math.max(1, ...toolsList.map(function (t) { return t.calls || 0; }));
        toolsWrap.innerHTML = toolsList.length
          ? toolsList.map(function (t) {
              const pct = Math.max(4, Math.round(((t.calls || 0) / maxToolCalls) * 100));
              return (
                '<div class="space-y-0.5">' +
                '<div class="flex justify-between text-xs"><span class="font-mono truncate">' + esc(t.tool) + '</span><span class="tabular-nums font-medium">' + fmtInt(t.calls) + "</span></div>" +
                '<div class="w-full h-1 rounded surface-subtle overflow-hidden"><div class="h-full bar-input rounded" style="width:' + pct + '%"></div></div>' +
                "</div>"
              );
            }).join("")
          : '<span class="muted-text text-xs">No tool calls recorded.</span>';

        const uSeries = uw.dailySeries || [];
        const maxDayTok = Math.max(1, ...uSeries.map(function (d) { return d.totalTokens || 0; }));
        document.getElementById("usage-daily-chart").innerHTML = uSeries.map(function (d) {
          const totalH = d.totalTokens > 0 ? Math.max(3, Math.round((d.totalTokens / maxDayTok) * 110)) : 2;
          const hCache = d.totalTokens > 0 ? Math.round(((d.cacheReadTokens || 0) / d.totalTokens) * totalH) : 0;
          const hIn = d.totalTokens > 0 ? Math.round(((d.inputTokens || 0) / d.totalTokens) * totalH) : 0;
          const hOut = Math.max(d.totalTokens > 0 ? 1 : 0, totalH - hCache - hIn);
          const tip = d.date + ": " + fmtTok(d.totalTokens) + " tok (cache " + fmtTok(d.cacheReadTokens) + ", in " + fmtTok(d.inputTokens) + ", out " + fmtTok(d.outputTokens) + ")";
          return (
            '<div class="flex-1 flex flex-col justify-end items-center h-full" title="' + esc(tip) + '">' +
            (d.totalTokens > 0
              ? '<div class="w-full max-w-4 flex flex-col justify-end rounded-t overflow-hidden">' +
                '<div class="bar-output w-full" style="height:' + hOut + 'px"></div>' +
                '<div class="bar-input w-full" style="height:' + hIn + 'px"></div>' +
                '<div class="bar-cache w-full" style="height:' + hCache + 'px"></div>' +
                "</div>"
              : '<div class="w-full max-w-4 surface-subtle rounded-t" style="height:2px"></div>') +
            "</div>"
          );
        }).join("");
        if (uSeries.length > 0) {
          document.getElementById("usage-daily-labels").innerHTML =
            "<span>" + esc(uSeries[0].date) + "</span>" +
            "<span>" + esc(uSeries[Math.floor(uSeries.length / 2)].date) + "</span>" +
            "<span>" + esc(uSeries[uSeries.length - 1].date) + "</span>";
        }
      } else {
        usageSubEl.textContent = "No local transcript.jsonl detected under Antigravity brain directory";
        document.getElementById("usage-total-tokens").textContent = "0";
        document.getElementById("usage-token-split").textContent = "in 0 · out 0";
        document.getElementById("usage-cache-hit").textContent = "0.0%";
        document.getElementById("usage-cache-saved").textContent = "saved $0.00 via cache";
        document.getElementById("usage-cache-tokens").textContent = "0 cached read";
        document.getElementById("usage-est-cost").textContent = "$0.00";
        roiBadgeEl.textContent = "ROI: n/a";
        document.getElementById("usage-roi-sub").textContent = "No transcript baseline";
        document.getElementById("usage-sessions-steps").textContent = "0 / 0";
        document.getElementById("usage-avg-step").textContent = "0 tools · avg 0/step";
        document.getElementById("usage-mix-bar").innerHTML = "";
        document.getElementById("usage-mix-legend").innerHTML = '<span class="muted-text text-xs">No token composition data.</span>';
        document.getElementById("usage-models-body").innerHTML =
          '<tr><td colspan="6" class="py-3 muted-text">Transcript directory unavailable.</td></tr>';
        document.getElementById("usage-tools-pills").innerHTML =
          '<span class="muted-text text-xs">No tool calls recorded.</span>';
        document.getElementById("usage-daily-chart").innerHTML = "";
        document.getElementById("usage-daily-labels").innerHTML = "";
      }

      renderSessionsTable();

      const alertsBar = document.getElementById("health-alerts-bar");
      if (alertsBar) {
        const chips = [];
        const latestSess = (uw && uw.recentSessions && uw.recentSessions[0]) || null;
        if (latestSess) {
          const lim = Math.max(1, Number(latestSess.contextLimit || 1000000));
          const pct = (Number(latestSess.lastPromptTokens || 0) / lim) * 100;
          if (pct >= 85) {
            chips.push({ cls: "bg-red-500/15 text-red-400 border-red-500/30", msg: "Context critical (" + pct.toFixed(0) + "%) — compact or start fresh" });
          } else if (pct >= 70) {
            chips.push({ cls: "bg-amber-500/15 text-amber-400 border-amber-500/30", msg: "Context high (" + pct.toFixed(0) + "%) — approaching compaction" });
          }
        }
        if (uw && (uw.steps || 0) >= 3) {
          if ((uw.cacheHitRate || 0) < 0.6) {
            chips.push({ cls: "bg-amber-500/15 text-amber-400 border-amber-500/30", msg: "Low cache hit (" + ((uw.cacheHitRate || 0) * 100).toFixed(0) + "%) — stabilize prompt prefix" });
          } else if ((uw.cacheHitRate || 0) >= 0.85) {
            chips.push({ cls: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30", msg: "Cache optimal (" + ((uw.cacheHitRate || 0) * 100).toFixed(0) + "%)" });
          }
        }
        if (uw && (uw.compactions || 0) >= 2) {
          chips.push({ cls: "bg-amber-500/15 text-amber-400 border-amber-500/30", msg: uw.compactions + " compactions in window" });
        }
        if ((METRICS.diet.estTokens || 0) >= 8000) {
          chips.push({ cls: "bg-amber-500/15 text-amber-400 border-amber-500/30", msg: "High session tax (" + fmtTok(METRICS.diet.estTokens) + "/turn)" });
        }
        if (!chips.length) {
          chips.push({ cls: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30", msg: "Healthy · Cache & Context nominal" });
        }
        alertsBar.innerHTML = chips.map(function (c) {
          return '<span class="px-2.5 py-1 rounded-md border text-xs font-medium ' + c.cls + '">' + esc(c.msg) + "</span>";
        }).join("");
      }

      document.getElementById("subtitle-meta").textContent =
        "Updated " + new Date(METRICS.generatedAt).toLocaleString() + " · Ledger: " + (METRICS.ledgerFile || "local");

      document.getElementById("kpi-saved-tokens").textContent = fmtTok(w.savedTokens);
      document.getElementById("kpi-saved-sub").textContent =
        fmtInt(w.blockedCalls) + " blocked calls · " + fmtInt(Math.round((w.blockedBytes || 0) / 1024)) + " KB kept out";

      document.getElementById("kpi-diet-tokens").textContent = fmtTok(METRICS.diet.estTokens) + " tok";
      document.getElementById("kpi-diet-sub").textContent =
        fmtInt(METRICS.diet.skills) + " skills · Rules: " + fmtTok(METRICS.diet.rulesTokens) + " · MCP: " + fmtTok(METRICS.diet.schemaTokens);

      if (METRICS.brain.available) {
        document.getElementById("kpi-brain-atoms").textContent = fmtInt(METRICS.brain.totalAtoms) + " atoms";
        document.getElementById("kpi-brain-sub").textContent =
          fmtInt(METRICS.brain.verifiedFacts) + " verified facts · " + fmtInt(METRICS.brain.totalObservations) + " session logs"
          + " · " + fmtInt((METRICS.brain.edits || {}).editsToday || 0) + " edits today";
      } else {
        document.getElementById("kpi-brain-atoms").textContent = "Offline";
        document.getElementById("kpi-brain-sub").textContent = "No brain.sqlite detected";
      }

      recalculateEconomics();

      // Render 14-day chart
      const series = w.dailySeries || [];
      const maxVal = Math.max(
        1,
        ...series.map(function (d) {
          return Math.max(d.savedTokens, d.toolTokens);
        })
      );
      document.getElementById("daily-chart").innerHTML = series
        .map(function (d) {
          const hSaved = Math.max(2, Math.round((d.savedTokens / maxVal) * 140));
          const hTool = Math.max(2, Math.round((d.toolTokens / maxVal) * 140));
          const tip = d.date + ": Saved " + fmtTok(d.savedTokens) + " tok (" + d.blocks + " blocks) | Tool out " + fmtTok(d.toolTokens) + " tok (" + d.calls + " calls)";
          return (
            '<div class="flex-1 flex items-end justify-center gap-0.5 h-full" title="' + esc(tip) + '">' +
            '<div class="w-2 rounded-t bar-saved" style="height:' + hSaved + 'px"></div>' +
            '<div class="w-2 rounded-t bar-tool" style="height:' + hTool + 'px"></div>' +
            "</div>"
          );
        })
        .join("");

      if (series.length > 0) {
        document.getElementById("daily-chart-labels").innerHTML =
          "<span>" + esc(series[0].date) + "</span>" +
          "<span>" + esc(series[Math.floor(series.length / 2)].date) + "</span>" +
          "<span>" + esc(series[series.length - 1].date) + "</span>";
      }

      // Render Tool Efficiency & Ratio Advisor
      const ratio = w.searchToSymbolRatio || 0;
      const ratioBadge = document.getElementById("ratio-badge");
      const alertBox = document.getElementById("efficiency-alert");
      ratioBadge.textContent = "Search / Symbol: " + ratio + "x";
      if (w.searchCalls > 10 && ratio > 5) {
        ratioBadge.className = "px-2 py-0.5 rounded text-xs font-medium bg-amber-500/15 text-amber-400 border border-amber-500/30";
        alertBox.innerHTML =
          '<span class="font-semibold text-amber-400">Optimization Opportunity:</span> ' +
          "Agents executed <b>" + w.searchCalls + "</b> text searches vs only <b>" + w.symbolCalls + "</b> AST symbol lookups (<code class='text-xs'>outline</code> / <code class='text-xs'>read_symbol</code>). Shifting known-symbol reads to <code class='text-xs'>read_symbol</code> cuts tool output tokens by ~65%.";
      } else {
        ratioBadge.className = "px-2 py-0.5 rounded text-xs font-medium bg-emerald-500/15 text-emerald-400 border border-emerald-500/30";
        alertBox.innerHTML =
          '<span class="font-semibold text-emerald-400">Balanced AST Routing:</span> ' +
          "Symbol tools (<code class='text-xs'>outline</code> / <code class='text-xs'>read_symbol</code>) are actively keeping raw grep volume bounded.";
      }

      const toolBody = document.getElementById("tool-table-body");
      if (!w.byTool || w.byTool.length === 0) {
        toolBody.innerHTML = '<tr><td colspan="4" class="py-3 muted-text">No MCP tool calls recorded in window.</td></tr>';
      } else {
        toolBody.innerHTML = w.byTool
          .map(function (t) {
            return (
              "<tr>" +
              '<td class="py-2 pr-3 font-mono font-medium">' + esc(t.tool) + "</td>" +
              '<td class="py-2 px-3 text-right tabular-nums">' + fmtInt(t.calls) + "</td>" +
              '<td class="py-2 px-3 text-right tabular-nums">' + fmtTok(t.outTokens) + "</td>" +
              '<td class="py-2 pl-3 text-right muted-text tabular-nums">' + fmtInt(t.avgMs) + " ms</td>" +
              "</tr>"
            );
          })
          .join("");
      }

      // Render Diet Groups
      const maxGroupTok = Math.max(
        1,
        ...(METRICS.diet.groups || []).map(function (g) {
          return g.tokens;
        })
      );
      document.getElementById("diet-groups-list").innerHTML = (METRICS.diet.groups || [])
        .slice(0, 7)
        .map(function (g) {
          const pct = Math.max(4, Math.round((g.tokens / maxGroupTok) * 100));
          return (
            '<div class="space-y-1">' +
            '<div class="flex justify-between text-xs">' +
            '<span class="font-mono truncate max-w-xs">' + esc(g.label) + " (" + g.items + ")</span>" +
            '<span class="tabular-nums font-medium">' + fmtTok(g.tokens) + " tok</span>" +
            "</div>" +
            '<div class="w-full h-1.5 rounded surface-subtle overflow-hidden">' +
            '<div class="h-full bar-tool rounded" style="width:' + pct + '%"></div>' +
            "</div>" +
            "</div>"
          );
        })
        .join("");

      document.getElementById("top-skills-pills").innerHTML = (METRICS.diet.topSkills || [])
        .slice(0, 8)
        .map(function (s) {
          return (
            '<span class="surface-subtle px-2 py-0.5 rounded text-xs font-mono">' +
            esc(s.name) + " · " + s.tokens + "t</span>"
          );
        })
        .join("");

      // Render Z-Brain Memory
      document.getElementById("brain-path-sub").textContent = METRICS.brain.available
        ? "SQLite WAL store · " + METRICS.brain.verifiedFacts + "/" + METRICS.brain.totalAtoms + " verified"
        : "SQLite database not initialized";

      document.getElementById("brain-projects-pills").innerHTML = (METRICS.brain.topProjects || [])
        .slice(0, 4)
        .map(function (p) {
          return (
            '<span class="px-2 py-0.5 rounded text-xs bg-blue-500/15 text-blue-400 border border-blue-500/30 font-mono">' +
            esc(p.project) + ": " + p.count +
            "</span>"
          );
        })
        .join("");

      document.getElementById("brain-recent-list").innerHTML = (METRICS.brain.recentAtoms || []).length
        ? METRICS.brain.recentAtoms
            .slice(0, 5)
            .map(function (a) {
              return (
                '<div class="surface-subtle rounded-lg p-2.5 space-y-0.5 text-xs">' +
                '<div class="flex items-center justify-between gap-2">' +
                '<span class="font-semibold truncate">#' + a.id + " · " + esc(a.question) + "</span>" +
                '<span class="muted-text font-mono shrink-0">' + esc(a.project) + "</span>" +
                "</div>" +
                '<div class="muted-text truncate">' + esc(a.fix) + "</div>" +
                "</div>"
              );
            })
            .join("")
        : '<div class="muted-text text-xs py-4 text-center">No episodic atoms harvested yet.</div>';

      const edits = METRICS.brain.edits || {};
      document.getElementById("edit-churn-pills").innerHTML = (edits.topFiles || [])
        .map(function (f) {
          const name = String(f.path || "").split("/").pop();
          return (
            '<span class="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 font-mono truncate max-w-[180px]" title="' +
            esc(f.path) + '">' + esc(name) + ": " + f.count +
            "</span>"
          );
        })
        .join("");

      const recentEdits = edits.recentEdits || [];
      document.getElementById("edit-recent-list").innerHTML = recentEdits.length
        ? recentEdits
            .map(function (e) {
              const mark = e.op === "create" ? "+" : e.op === "delete" ? "-" : "~";
              return (
                '<div class="flex items-center justify-between gap-2 text-xs font-mono">' +
                '<span class="truncate" title="' + esc(e.path) + '">' + mark + " " + esc(e.path) + "</span>" +
                '<span class="muted-text shrink-0">+' + e.added + "/-" + e.removed + " · " + esc(e.tool) + "</span>" +
                "</div>"
              );
            })
            .join("")
        : '<div class="muted-text text-xs py-2 text-center">No edits recorded yet. z-brain starts tracking on the next file change.</div>';

      renderBlocksTable();
    }

    function refreshMetrics() {
      if (!LIVE_MODE) {
        switchState("loading");
        setTimeout(function () {
          switchState("populated");
          renderAll();
        }, 180);
        return;
      }
      switchState("loading");
      fetch("/api/metrics")
        .then(function (r) {
          if (!r.ok) throw new Error("HTTP " + r.status);
          return r.json();
        })
        .then(function (fresh) {
          METRICS = fresh;
          switchState("populated");
          renderAll();
        })
        .catch(function (err) {
          document.getElementById("error-detail").textContent =
            "Could not fetch /api/metrics (" + err.message + "). Verify the ephemeral server is running or click Retry Connection.";
          switchState("error");
        });
    }

    function retryFromError() {
      if (LIVE_MODE) {
        refreshMetrics();
      } else {
        switchState("populated");
        renderAll();
      }
    }

    setWindow("d30");`;

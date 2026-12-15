/**
 * Shared SessionStart continuity brief for Claude/Antigravity session-start.mjs and Cursor sessionStart.
 */
import { getDb, getRecentObservations, getRecentAtoms, getRecentFileEvents, getWikiStats } from './db.mjs';
import { detectCurrentProject } from './search.mjs';
import { reconcile } from './edit-observer.mjs';
import { isNonProjectSystemDir, resolveWorkspace } from './workspace.mjs';
import { loadRuntimeModule } from './capability-loader.mjs';

async function loadPendingHandover(workspace) {
  try {
    const mod = await loadRuntimeModule('harness-state.mjs', { from: import.meta.url });
    if (!mod || typeof mod.readWorkspaceHandover !== 'function') return null;
    return mod.readWorkspaceHandover(workspace);
  } catch {
    return null;
  }
}

async function loadProposalReminder(workspace) {
  try {
    const mod = await loadRuntimeModule('harness-proposals.mjs', { from: import.meta.url });
    if (!mod || typeof mod.openProposals !== 'function') return '';
    return mod.describeProposalReminder(mod.openProposals(workspace));
  } catch {
    return '';
  }
}

/**
 * @param {string} cwd
 * @param {{ reconcileBudgetMs?: number, maxFiles?: number, sessionId?: string }} [opts]
 * @returns {Promise<string|null>}
 */
export async function buildContinuityBrief(cwd, opts = {}) {
  if (!cwd || isNonProjectSystemDir(cwd)) return null;
  const project = detectCurrentProject(cwd);
  if (!project || project === 'global') return null;

  const db = getDb();
  const workspace = resolveWorkspace(cwd);
  try {
    reconcile(db, {
      cwd: workspace,
      budgetMs: opts.reconcileBudgetMs ?? 900,
      maxFiles: opts.maxFiles ?? 800,
      sessionId: opts.sessionId || 'session-start',
    });
  } catch {}

  const recentObs = getRecentObservations(db, { project, limit: 2 });
  const recentAtoms = getRecentAtoms(db, { project, limit: 2 });
  const recentChanges = getRecentFileEvents(db, { workspace, limit: 3 });
  let wikiStats = { total: 0, modules: 0, stale: 0 };
  try {
    wikiStats = getWikiStats(db, workspace);
  } catch {}

  const handover = await loadPendingHandover(workspace);
  const proposalReminder = await loadProposalReminder(workspace);

  if (
    recentObs.length === 0 &&
    recentAtoms.length === 0 &&
    recentChanges.length === 0 &&
    wikiStats.total === 0 &&
    !handover &&
    !proposalReminder
  ) {
    return null;
  }

  const parts = [];
  if (handover?.summary) parts.push(`Handover: ${handover.summary}`);
  if (proposalReminder) parts.push(proposalReminder);
  if (recentObs[0]) parts.push(`Recent decision/milestone: [${recentObs[0].type}] ${recentObs[0].title}`);
  if (recentAtoms.length) {
    parts.push(`Key gotchas: ${recentAtoms.map((a) => `[#${a.id}] ${a.gotcha_fix || a.question}`).join('; ')}`);
  }
  if (recentChanges.length) {
    parts.push(`Recent edits: ${recentChanges.map((e) => `${e.path} (${e.op})`).join(', ')}`);
  }
  if (wikiStats.total > 0) {
    parts.push(
      `Wiki: ${wikiStats.modules} modules${wikiStats.stale > 0 ? ` (${wikiStats.stale} stale)` : ''} — call zbrain_wiki(action:"map")`
    );
  }
  return `[z-brain continuity: project "${project}"] ${parts.join(' | ')}.`;
}
